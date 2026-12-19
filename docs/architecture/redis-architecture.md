# Redis Architecture

## Role of Redis in Vantaq

Redis serves as the transient coordination and queuing layer for Vantaq. It holds job state that requires fast access and real-time coordination, while PostgreSQL provides the persistent, durable record. Redis is **not** the source of truth for job completion or final results - it is a performance layer and coordination mechanism.

### Redis Data Structures Used

| Structure | Purpose | Key Pattern |
|-----------|---------|-------------|
| **Sorted Sets** (`ZSET`) | Job queues with priority ordering | `vantaq:queue:{queue_id}:jobs` |
| **Lists** (`LIST`) | Simple FIFO job queues | `vantaq:queue:{queue_id}:waiting` |
| **Streams** (`STREAM`) | Event sourcing and job status updates | `vantaq:queue:{queue_id}:events` |
| **Hashes** (`HASH`) | Worker metadata and heartbeats | `vantaq:worker:{worker_id}` |
| **Strings** (`STRING`) | Simple key-value state | Various |

---

## 1. Job Queue Implementation

### Primary Structure: Sorted Sets

**Key pattern**: `vantaq:queue:{queue_id}:jobs`

**Why Sorted Sets over Lists or Streams:**

| Structure | Choice Reason |
|-----------|--------------|
| **Sorted Sets** | Native priority support via score; `ZRANGEBYSCORE` for priority dispatch; `ZREM` for job claiming; supports delayed jobs via `delay_until` score |
| **Lists** | No priority support; only FIFO; would require separate priority sorting logic |
| **Streams** | Overkill for simple queueing; better for event sourcing; higher overhead |

### Sorted Set Member Structure

- **Member**: Job ID (UUID string)
- **Score**: Priority value (higher = more urgent) OR `delay_until` timestamp for delayed jobs

### Operations

| Operation | Redis Command | Description |
|-----------|--------------|-------------|
| Enqueue job | `ZADD vantaq:queue:{queue_id}:jobs <priority> <job_id>` | Add job with priority |
| Dequeue highest priority | `ZRANGE vantaq:queue:{queue_id}:jobs 0 0 WITHSCORES` then `ZREM` | Get and remove highest priority |
| Peek at next job | `ZRANGE vantaq:queue:{queue_id}:jobs 0 0 WITHSCORES` | View without removing |
| Remove job | `ZREM vantaq:queue:{queue_id}:jobs <job_id>` | Cancel/delete job |
| Get jobs by score range | `ZRANGEBYSCORE vantaq:queue:{queue_id}:jobs <min> <max>` | Filter by priority/delay |

### Delayed Job Scheduling

Delayed jobs use the `delay_until` timestamp as the sorted set score:

```redis
ZADD vantaq:queue:{queue_id}:jobs <delay_until_timestamp> <job_id>
```

When a worker checks for ready jobs:

```redis
ZRANGEBYSCORE vantaq:queue:{queue_id}:jobs -inf <current_timestamp>
```

These jobs are then moved from the "delayed" zone to the "active" zone.

---

## 2. Worker Coordination

### Worker Heartbeats

**Key pattern**: `vantaq:worker:{worker_id}`

**Hash fields**:
- `status`: `idle|active|draining|offline`
- `last_heartbeat`: Unix timestamp
- `queue_id`: Current queue being served
- `job_id`: Currently executing job (nullable)
- `concurrency`: Configured concurrency

**Renewal**: Worker process periodically calls `HSET` to update `last_heartbeat`.

**Expiration**: If no heartbeat received within `HEARTBEAT_TIMEOUT` (e.g., 30 seconds), worker is considered dead and its claimed jobs are released.

### Distributed Locking for Job Claiming

**Key pattern**: `vantaq:lock:job:{job_id}`

**Lock value**: Worker ID

**Acquisition**: 
1. Worker attempts `SET vantaq:lock:job:{job_id} <worker_id> NX PX <lease_ms>`
2. If OK, worker has claimed the job and lease expires in `lease_ms`
3. If nil, another worker already claimed it

**Renewal**: Worker periodically renews the lease with `EX` extension.

**Release**: After job completion, `DEL vantaq:lock:job:{job_id}`.

### Queue Pause/Resume

**Key pattern**: `vantaq:queue:{queue_id}:paused`

**Operation**: 
- `SET vantaq:queue:{queue_id}:paused 1` → pause queue
- `SET vantaq:queue:{queue_id}:paused 0` → resume queue
- Worker checks this before attempting to dequeue

---

## 3. Job Status Events (Streams)

### Primary Structure: Redis Streams

**Key pattern**: `vantaq:queue:{queue_id}:events`

**Why Streams**:
- Event sourcing: every job state change is a permanent record
- Consumer groups: multiple consumers can fan out from the same stream
- Backpressure: stream consumer flow control
- XREAD: efficient reading of new events only

### Stream Events

| Event Type | Fields |
|------------|--------|
| `job_enqueued` | `job_id`, `queue_id`, `priority`, `delayed_until` |
| `job_claimed` | `job_id`, `worker_id`, `lease_expiry` |
| `job_started` | `job_id`, `worker_id`, `started_at` |
| `job_completed` | `job_id`, `worker_id`, `result`, `duration_ms` |
| `job_failed` | `job_id`, `worker_id`, `error`, `attempts` |
| `job_cancelled` | `job_id`, `cancelled_by` |

### Consumer Group Pattern

Each worker process subscribes to a consumer group:

```
XREADGROUP GROUP worker-1 vantaq:queue:{queue_id}:events STREAM $
```

This ensures:
- Each event is processed by exactly one worker in the group
- Failed processing can be retried via XACK/NACK
- Event ordering is preserved per consumer group

---

## 4. What Happens on Redis Restart

### Transient State Loss

When Redis restarts, the following **volatile** state is lost:

| Data Type | Lost on Restart | Recovery Strategy |
|-----------|-----------------|-------------------|
| Job queue sorted sets | Yes | Rebuild from PostgreSQL |
| Worker heartbeat state | Yes | Re-sync from PostgreSQL worker table |
| In-flight job leases | Yes | Detect via PostgreSQL `status != COMPLETED` |
| Stream consumer offsets | Yes | Reset to latest; re-emit events from PostgreSQL |
| paused queue state | Yes | Re-read from PostgreSQL queues table |

### Recovery Procedure

1. **On Redis startup**:
   - Load queue configurations from PostgreSQL `queues` table
   - Re-enqueue all non-completed jobs from PostgreSQL `jobs` table
   - Re-register worker heartbeats from PostgreSQL `workers` table
   - Reset stream consumer groups to latest

2. **Re-enqueue logic**:
   ```sql
   -- Select jobs that are ACTIVE or FAILED but not yet recovered
   SELECT id, payload, priority FROM jobs 
   WHERE status IN ('ACTIVE', 'FAILED') 
     AND completed_at IS NULL
   ```

3. **For each job**, re-add to Redis sorted set with original priority.

4. **Worker re-registration**: Workers must re-connect and send heartbeats to be recognized.

### Durability Guarantees

- **PostgreSQL is the source of truth**: All job records, even those only in Redis, have a PostgreSQL twin
- **Reconciliation job**: A background process periodically verifies Redis ⇄ PostgreSQL consistency
- **No silent data loss**: If a job disappears from Redis, it remains in PostgreSQL and can be re-enqueued

### Trade-off: Redis Streams vs Lists for Events

| Aspect | Streams | Lists |
|--------|---------|-------|
| Persistence across restarts | Partial (records exist but offsets reset) | No (lists lost) |
| Multiple consumers | Yes (consumer groups) | No (only one consumer) |
| Backpressure support | Yes | No |
| Memory overhead | Higher | Lower |
| Use case choice | **Streams** for event sourcing and multi-worker coordination | Lists for simple FIFO queues |

**Decision**: Use **Sorted Sets for job queues** (priority ordering) + **Streams for event sourcing**. Do not use Lists as the primary queue structure.

---

## 5. Redis Key Naming Convention

```
vantaq:queue:{queue_id}:jobs           → Sorted set of job IDs with priority scores
vantaq:queue:{queue_id}:waiting        → List of waiting job IDs (legacy/alternative)
vantaq:queue:{queue_id}:events         → Redis stream of job status events
vantaq:queue:{queue_id}:paused         → Boolean (0/1) whether queue is paused
vantaq:worker:{worker_id}             → Hash of worker metadata
vantaq:lock:job:{job_id}               → Lock identifier (worker ID)
vantaq:deadletter:{queue_id}           → Sorted set of failed jobs (dead-letter queue)
```

---

## 6. Configuration Parameters

| Parameter | Default | Description |
|-----------|---------|-------------|
| `HEARTBEAT_INTERVAL` | 10s | How often worker sends heartbeat |
| `HEARTBEAT_TIMEOUT` | 30s | Time before worker considered dead |
| `LEASE_DURATION` | 60s | Job claim lease expiry in milliseconds |
| `LEASE_RENEWAL_INTERVAL` | 20s | How often worker renews its lease |
| `DELAYED_JOB_CHECK_INTERVAL` | 1s | How often scheduler checks for ready delayed jobs |
| `DEADLETTER_MOVE_AFTER` | 3 attempts | Move job to dead-letter after N failed attempts |