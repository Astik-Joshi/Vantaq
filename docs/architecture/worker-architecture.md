# Worker Architecture

## Worker Process Design

Worker processes are independent Node.js processes that claim and execute jobs from Vantaq queues. They are the computational engine of the system and must be designed for reliability, observability, and graceful degradation.

### Worker Lifecycle

```mermaid
flowchart TD
    A[Worker Startup] --> B[Register in Redis]
    B --> C[Send Initial Heartbeat]
    C --> D[Enter Main Loop]
    D --> E{Has Available Concurrency?}
    E -->|Yes| F[Dequeue Job]
    E -->|No| G[Wait for Heartbeat/Tick]
    F --> H[Execute Job]
    H --> I[Report Result (COMPLETED/FAILED)]
    I --> J[Release Lease]
    J --> K[Update Worker State]
    G --> D
    K --> D
    style Worker start fill:#e3f2fd,stroke:#1976d2,stroke-width:2px
```

### 1. Worker Registration

**On startup**, each worker process must:

1. **Generate a unique worker ID** (UUID v4)
2. **Register in Redis** using hash key `vantaq:worker:{worker_id}`
3. **Set initial fields**:
   - `status`: `connecting` → `idle` after first heartbeat
   - `concurrency`: Configurable concurrency limit (default 1)
   - `connected_at`: Current timestamp
   - `last_heartbeat`: Current timestamp
4. **Subscribe to job queue events** via Redis Streams consumer group
5. **Register WebSocket connection** with backend for real-time status updates

**Registration payload** (stored as Redis hash fields):
```redis
HSET vantaq:worker:{worker_id}
  status "idle"
  concurrency 4
  connected_at <unix-timestamp>
  last_heartbeat <unix-timestamp>
  queue_id null      -- Currently serving queue (nullable)
  job_id null        -- Currently executing job (nullable)
```

**Failure on duplicate registration**: If worker ID already exists, it's a restart; update the existing record rather than erroring.

---

### 2. Worker Identification

Each worker is identified by:

| Identifier | Type | Source | Uniqueness |
|------------|------|--------|------------|
| `worker_id` | UUID | Process startup | Globally unique (v4) |
| `redis_key` | String | `vantaq:worker:{worker_id}` | Maps to Redis hash |
| `process_pid` | Integer | OS process ID | Per-machine, not global |
| `name` | String | Admin/configurable | Human-readable, not unique |

**Worker info API endpoint** (`GET /api/v1/workers/{worker_id}`):
- Returns worker metadata from PostgreSQL
- Current status, concurrency, last heartbeat, connected queues
- Health check endpoint available

---

### 3. Heartbeats

**Purpose**: Detect dead/lost workers and release their claimed jobs.

**Heartbeat mechanism**:
- Worker sends `HSET vantaq:worker:{worker_id} last_heartbeat <now>` every `HEARTBEAT_INTERVAL` (default 10s)
- Redis TTL on hash key: auto-expiry after `HEARTBEAT_TIMEOUT` (default 30s) if no updates

**Heartbeat flow**:
```mermaid
sequenceDiagram
    participant W as Worker
    participant R as Redis
    participant P as PostgreSQL
    participant M as Monitor
    
    W->>R: HSET vantaq:worker:{id} last_heartbeat <now> (every 10s)
    R->>W: OK
    R->>M: (implicit via TTL expiry check)
    
    Note over M: If no update for 30s,\nworker considered dead
    
    M->>P: SELECT * FROM jobs WHERE worker_id = {id} AND status = 'ACTIVE'
    P->>M: Return ACTIVE jobs with worker_id
    M->>R: DEL vantaq:lock:job:{job_id} (release locks)
    M->>P: UPDATE jobs SET status = 'WAITING', started_at = NULL WHERE ...
```

**Stale heartbeat detection**:
- Monitoring system (Prometheus + Grafana) alerts if `last_heartbeat < now - HEARTBEAT_TIMEOUT`
- Background reconciliation job also detects and handles this

**Heartbeat TTL strategy**:
- Redis hash has no explicit TTL; relies on monitoring process
- Alternative: Set TTL on hash key and worker re-sets it every interval
- Vantaq chooses: No explicit TTL; reconciliation job checks age

---

### 4. Configurable Concurrency

Each worker declares a maximum number of simultaneous job executions.

**Concurrency enforcement**:
- Worker tracks `active_jobs` counter internally
- Before dequeueing, check `active_jobs < concurrency`
- Increment counter before job execution
- Decrement counter after job completion (success or failure)

**Per-worker concurrency config**:
- Set via environment variable `VANTAQ_WORKER_CONCURRENCY` or Redis hash field
- Can be different per worker for heterogeneous fleets
- Default: 1 (single-job-per-worker)

**Database tracking**:
```sql
-- Workers table stores the configured concurrency
SELECT concurrency FROM workers WHERE id = $1;

-- Query active jobs per worker
SELECT COUNT(*) FROM jobs WHERE worker_id = $1 AND status = 'ACTIVE';
```

**Concurrency guard** (pseudocode):
```javascript
async function claimJobIfUnderConcurrency(workerId) {
  // Check current active count
  const activeCount = await getActiveJobCount(workerId);
  if (activeCount >= configuredConcurrency) {
    return null;  // At capacity, wait
  }
  
  // Attempt to dequeue
  const job = await dequeueJob();
  if (job) {
    await incrementActiveCount(workerId);
  }
  return job;
}
```

---

### 5. Job Claiming (Detailed)

**Atomic claim flow** (combining distributed lock + queue removal):

```mermaid
sequenceDiagram
    participant W as Worker
    participant R as Redis
    participant P as PostgreSQL
    
    W->>R: ZRANGEBYSCORE vantaq:queue:jobs -inf <now> LIMIT 0 1
    R->>W: ["job-123"]
    
    alt Job queue empty
        W: Wait and retry
    end
    
    W->>R: SET vantaq:lock:job:job-123 <worker_id> NX PX 60000
    alt Lock acquired
        R->>W: "OK"
        
        W->>R: ZREM vantaq:queue:jobs job-123
        R->>W: 1
        
        W->>P: UPDATE jobs SET status='ACTIVE', started_at=NOW(), worker_id=$1 WHERE id='job-123' AND status='WAITING'
        P->>W: Row count (1 if success, 0 if already claimed)
        
        alt DB update succeeded
            W: Execute job
        else
            W->>R: DEL vantaq:lock:job:job-123 (release lock)
            W->>R: ZADD vantaq:queue:jobs <score> job-123 (re-enqueue)
            W: Go back to dequeue
        end
    else
        alt Lock not acquired
        R->>W: nil
        W: Another worker claimed it; wait and retry
        end
    end
```

**Key atomicity properties**:
1. Lua script ensures `ZRANGEBYSCORE` → `SET` → `ZREM` is atomic as a single Redis operation
2. `SET NX PX` ensures only one worker gets the lock (compare-and-swap)
3. PostgreSQL `UPDATE ... WHERE status = 'WAITING'` is an optimistic concurrency check
4. If DB update returns 0 rows, another worker claimed it via the lock; re-enqueue during reconciliation (within 60s)

**Lua script for fully atomic claim** (recommended):

```lua
-- KEYS[1] = queue sorted set (vantaq:queue:{id}:jobs)
-- KEYS[2] = lock key (vantaq:lock:job:{job_id})
-- ARGV[1] = worker_id (for lock value)
-- ARGV[2] = lease_ms (lock TTL in milliseconds)
-- ARGV[3] = max_score (job must have score <= this to be eligible)

-- Step 1: Get highest priority ready job
local job = redis.call('ZRANGEBYSCORE', KEYS[1], '-inf', ARGV[3], 'LIMIT', 0, 1)

if #job == 0 then
    return nil
end

job = job[1]

-- Step 2: Try to acquire lock FIRST (critical ordering for at-least-once guarantee)
local lock_acquired = redis.call('SET', KEYS[2], ARGV[1], 'NX', 'PX', ARGV[2])

if not lock_acquired then
    -- Lock failed - another worker claimed it, job stays in queue
    return nil
end

-- Step 3: Lock acquired successfully, remove from queue
redis.call('ZREM', KEYS[1], job)

return job
```

**Why this ordering matters for at-least-once delivery**:

1. **Lock first, then remove**: If `SET` succeeds, we own the claim. Only then do we remove from the queue.
2. **If lock fails**: Job remains in the queue for other workers to claim - no job loss.
3. **PostgreSQL sync**: After Redis returns the job, worker updates `jobs.status = 'ACTIVE'` in PostgreSQL. If DB update fails (due to optimistic lock), the job is re-enqueued during the next reconciliation cycle (within 60s).

**Alternative pattern (less optimal)**: Some implementations remove from queue before locking (`ZREM` → `SET`). This violates at-least-once because if `SET` fails, the job is permanently lost from the queue.

---

### 6. Execution Timeouts

**Purpose**: Prevent jobs from running forever due to hung code or infinite loops.

**Execution timeout mechanism**:
- Each job has a configurable `execution_timeout` (per queue or per job type)
- Worker sets a timeout timer when job starts execution
- If timeout expires, worker kills the job process and marks it FAILED

**Timeout configuration**:
| Source | Default | Description |
|--------|---------|-------------|
| Queue-level `max_execution_time` | 300s (5 min) | Max time any job in this queue can run |
| Job-level `execution_timeout` | NULL (use queue default) | Override for specific job |
| System default | 300s | Fallback if queue not configured |

**Timeout action**:
1. Worker's internal timeout callback fires
2. Kill the job subprocess (if spawning separate process)
3. Mark job as FAILED in PostgreSQL
4. Set `error = "Execution timeout exceeded"`
5. Release lease (see Retry and Failure Recovery)
6. Emit `job_timeout` event to Redis stream

**Soft vs Hard timeout**:
- **Soft timeout** (configurable grace period): Log warning, attempt clean shutdown
- **Hard timeout**: Force kill process after grace period

---

### 7. Graceful Shutdown

**Trigger signals**:
- SIGTERM (standard Unix signal)
- SIGINT
- API request to `/api/v1/workers/{worker_id}/shutdown`
- Docker `docker stop` with timeout

**Shutdown flow**:
```mermaid
sequenceDiagram
    participant W as Worker
    participant R as Redis
    participant P as PostgreSQL
    participant Q as Queue
    
    Note over W: SIGTERM received
    
    W->>R: HSET vantaq:worker:{id} status "draining"
    
    W->>Q: For each ACTIVE job:
      W->>R: DEL vantaq:lock:job:{job_id} (release lease)
      W->>P: UPDATE jobs SET status = 'WAITING', started_at = NULL WHERE id = job_id
    
    W->>R: HSET vantaq:worker:{id} status "idle"
    
    pause 5s  -- Wait inbound job completions
    
    W: Exit process
```

**Key rules**:
1. **No new job claims** during shutdown (status changes to `draining`)
2. **In-flight jobs** get their leases released; they become WAITING and can be re-claimed
3. **Wait for pending completions** (configurable timeout, default 30s)
4. **Force exit** after timeout if still running

**Docker Compose example**:
```yaml
workers:
  command: >-
    node --max-old-space-size=4096 worker.js
    --shutdown-timeout 30
    --graceful true
```

---

### 8. Worker Crash Detection

**Detection mechanisms**:

| Mechanism | Timeout | Action |
|-----------|---------|--------|
| **Heartbeat miss** | 30s (3 × HEARTBEAT_INTERVAL) | Release locks, re-enqueue jobs |
| **Lease expiry** | 60s (LEASE_DURATION) | Release lock, job returns to WAITING |
| **Execution timeout** | Configurable (default 5 min) | Mark FAILED, release resources |
| **Monitoring alert** | 60s without heartbeat | Prometheus alert fired |

**Crash recovery flow**:
1. Heartbeat misses 3 consecutive intervals (30s)
2. Monitoring detects no heartbeat for 30s
3. Background reconciliation job queries PostgreSQL for ACTIVE jobs with `worker_id = X`
4. For each such job:
   - `UPDATE jobs SET status = 'WAITING', started_at = NULL, worker_id = NULL`
   - `ZREM vantaq:lock:job:{job_id}` (release lock in Redis)
   - `ZADD vantaq:queue:{queue_id}:jobs <original_score> <job_id>` (re-enqueue)
5. Worker record in Redis marked `offline`
6. Available for re-claim by other workers

**What happens to in-progress job when worker crashes**:
- Job was ACTIVE with lease on lock key
- Lease expires after `LEASE_DURATION` (60s) if no renewal
- Job returns to WAITING state
- Available for another worker to claim
- Original execution result is lost (if any); job re-executes from scratch

**No assumption that original process will return**: Recovery is designed to be handled by other available workers.

---

### 9. Lease Renewal

**Purpose**: Extend the claim lease while a job is actively being executed, preventing premature expiry.

**Renewal flow**:
1. Worker executes job code
2. Periodically (every `LEASE_RENEWAL_INTERVAL`, default 20s), worker calls:
   ```redis
   HSET vantaq:worker:{worker_id} last_heartbeat <now>
   ```
   OR
   ```redis
   EXPIRE vantaq:lock:job:{job_id} <new_lease_ms>
   ```
3. If worker crashes, no more renewals → lease expires → job becomes available

**Renewal conditions**:
- Only renew if currently executing the job (worker_id matches)
- Do not renew if job already COMPLETED or FAILED
- Maximum renewal count per job (prevents infinite lease extension on hung jobs)

**Lua script for atomic renewal**:
```lua
-- KEYS[1] = lock key vantaq:lock:job:{job_id}
-- KEYS[2] = worker hash key vantaq:worker:{worker_id}
-- ARGV[1] = worker_id
-- ARGV[2] = new_lease_ms
-- Expected: lock was set by this worker
if redis.call('GET', KEYS[1]) == ARGV[1] then
    redis.call('EXPIRE', KEYS[1], ARGV[2])
    redis.call('HSET', KEYS[2], 'last_heartbeat', tonumber(ARGV[3]))
    return 1
end
return 0  -- Lock no longer held by this worker
```

---

### 10. Worker Capacity Management

**Per-project worker capacity**:
- Each project can configure `max_concurrency` via queues table
- Workers serving a project respect that project's concurrency limit
- Global fleet-level concurrency also possible

**Worker pool sizing**:
- Rule of thumb: `concurrency × number_of_worker_processes ≈ CPU_cores × 2`
- I/O-bound jobs: higher concurrency acceptable
- CPU-bound jobs: keep concurrency low (1-2 per core)

**Monitoring metrics**:
- `vantaq_worker_active_jobs` - Current active jobs per worker
- `vantaq_worker_queue_depth` - Jobs waiting in queue
- `vantaq_worker_cpu_usage` - Process CPU utilization
- `vantaq_worker_memory_usage` - RSS memory usage

**Auto-scaling consideration**:
- Horizontal scaling: add more worker process instances
- Vertical scaling: increase concurrency per worker (if I/O bound)
- Metrics-driven: scale out when `queue_depth / active_workers` exceeds threshold

---

### 11. Worker Process Models

| Model | Description | Pros | Cons |
|-------|-------------|------|------|
| **Single-process per instance** | One worker process per VM/container | Simple, isolated, easy debugging | Underutilized CPU on I/O bound |
| **Multi-process (cluster)** | Master process spawns worker sub-processes | Better CPU utilization, crash isolation | Complex signal handling, shared state |
| **Worker as server** | Long-running HTTP server; jobs via API calls | Flexible, can be scaled by load balancer | Higher latency, more complex |
| **Serverless workers** | Function-as-a-service (FaaS) per job | Automatic scaling, zero ops | Cold start latency, cost at scale, limited execution time |

**Vantaq default**: Multi-process cluster model (Node.js `cluster` module or PM2), as it best balances simplicity and utilization for typical background job workloads.

---

## Worker Architecture Summary Table

| Component | Responsibility | Key Data Store | Recovery Mechanism |
|-----------|---------------|----------------|-------------------|
| **Registration** | Init, declare identity | Redis hash `vantaq:worker:{id}` | Re-register on restart |
| **Heartbeat** | Liveness detection | Redis hash field `last_heartbeat` | Reconciliation job |
| **Concurrency** | Limit simultaneous jobs | Internal counter + DB | Reset on crash |
| **Job Claiming** | Atomic dequeue + lock | Redis sorted set + lock hash | Lease expiry + Lua script |
| **Execution** | Run job code | Process internal + PostgreSQL | Execution timeout |
| **Lease Renewal** | Extend claim timeout | Redis lock TTL + heartbeat | Stop on crash |
| **Graceful Shutdown** | Clean exit | Status transition + lock release | Draining period |
| **Crash Detection** | Detect dead workers | Heartbeat + lease expiry | Job re-enqueue + re-claim |

---

## Failure Scenario: Worker Crashes During Job Execution

```mermaid
sequenceDiagram
    participant W as Worker Process
    participant R as Redis
    participant P as PostgreSQL
    participant O as Other Worker
    
    W->>R: HSET last_heartbeat <now> (last seen)
    Note over W: Worker process crashes/exits unexpectedly
    
    Note over R: No more heartbeats received
    
    alt Lease still held
        R->>P: (background reconciliation)
        P->>R: UPDATE jobs SET status='WAITING', worker_id=NULL WHERE id=job AND worker_id=W.id
        R->>P: OK
        R->>R: ZREM lock:job:job_id (release lock via TTL expiry)
        R->>R: ZADD queue:jobs <score> job_id (re-enqueue)
    
    alt Another worker available
        O->>R: ZRANGEBYSCORE queue:jobs -inf <now>
        R->>O: Return job_id
        O->>R: SET lock:job:job_id NX PX 60000
        O: Execute job (new execution)
    else
        No workers available; job waits for manual intervention
    end
    
    Note: Job will be re-executed by available worker within LEASE_DURATION (60s)
```

**Key outcome**: Within 60 seconds of worker crash, the job is back in the queue and available for another worker. No manual intervention required for normal operations.
