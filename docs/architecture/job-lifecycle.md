# Job Lifecycle

## Job States

Vantaq jobs transition through the following states:

```mermaid
stateDiagram-v2 [*] --> WAITING
    stateDiag_v2 [*] --> DELAYED
    stateDiag_v2 [*] --> ACTIVE
    stateDiag_v2 [*] --> COMPLETED
    stateDiag_v2 [*] --> FAILED
    stateDiag_v2 [*] --> CANCELLED

    direction LR

    WAITING --> ACTIVE: Worker claims job
    WAITING --> DELAYED: Job scheduled for future execution
    DELAYED --> ACTIVE: Delayed job execution time reached
    ACTIVE --> COMPLETED: Job executed successfully
    ACTIVE --> FAILED: Job execution threw unhandled error
    ACTIVE --> CANCELLED: Job cancelled via API
    FAILED --> ACTIVE: Retry scheduled (within max attempts)
    FAILED --> DEADLETTER: Max attempts exceeded
    FAILED --> CANCELLED: Cancellation requested
    CANCELLED --> [*]: Terminal state
```

### State Descriptions

| State | Description | Transitions From | Transitions To |
|-------|-------------|------------------|----------------|
| **WAITING** | Job is enqueued and waiting to be claimed by a worker | ENQUEUE | ACTIVE, DELAYED |
| **DELAYED** | Job is scheduled for future execution; not yet eligible for claiming | WAITING, ACTIVE (retry) | ACTIVE (when delay time reaches) |
| **ACTIVE** | Job is being executed by a worker; holds a lease | DEQUEUE, DELAYED → ACTIVE | COMPLETED, FAILED, CANCELLED |
| **COMPLETED** | Job executed successfully; result stored | ACTIVE | [*] (terminal) |
| **FAILED** | Job execution failed; may be retried | ACTIVE | ACTIVE (retry), DEADLETTER |
| **CANCELLED** | Job was explicitly cancelled by user or system | ACTIVE, FAILED | [*] (terminal) |

---

## State Transitions

### 1. ENQUEUE → WAITING (Job Submission)

**Initiator**: API request (client submits job)

**Conditions**:
- Authentication validated
- API key has permissions to submit to target queue
- Job payload validated against schema
- Queue exists and is not paused

**Database changes** (PostgreSQL):
```sql
INSERT INTO jobs (
    queue_id, project_id, user_id, title, payload, priority,
    status, max_attempts, delay_until
) VALUES ($1, $2, $3, $4, $5, $6, 'WAITING', $7, NULL);
```

**Redis changes**:
```redis
ZADD vantaq:queue:{queue_id}:jobs <priority> <job_id>
```

**Failure possibilities**:
- Queue not found → 404
- Queue paused → 409 Conflict
- Payload validation failure → 400 Bad Request
- API key insufficient permissions → 403 Forbidden

**Recovery**: Job record exists in PostgreSQL; if Redis enqueue fails, reconciliation job re-attempts.

---

### 2. WAITING → ACTIVE (Worker Claims Job)

**Initiator**: Worker process

**Conditions**:
- Worker is connected and marked `ACTIVE` in Redis
- Worker has available concurrency slots
- Job is at the head of the priority queue (or highest priority available)
- Job's `delay_until` <= NOW() (if delayed)

**Database changes** (PostgreSQL):
```sql
UPDATE jobs 
SET status = 'ACTIVE', started_at = NOW()
WHERE id = $1 AND status = 'WAITING'
RETURNING *;  -- Optimistic lock: only update if still WAITING
```

**Redis changes**:
```redis
-- Acquire distributed lock on the job
SET vantaq:lock:job:{job_id} <worker_id> NX PX <lease_ms>

-- Remove from queue sorted set
ZREM vantaq:queue:{queue_id}:jobs <job_id>

-- Mark worker as active (if not already)
HSET vantaq:worker:{worker_id} status "active" last_heartbeat <now>
```

**Failure possibilities**:
- Job already claimed by another worker (optimistic lock fails) → worker retries dequeue
- Worker crashes before completing → lease expires, job becomes WAITING again
- Redis downtrace → job remains in queue; reconciliation handles it

**Recovery**: If worker crashes, `LEASE_DURATION` milliseconds after claim expiry, the lock is released and the job returns to WAITING state. The `started_at` field helps detect stalls.

---

### 3. ACTIVE → COMPLETED (Successful Execution)

**Initiator**: Worker process after successful job execution

**Conditions**:
- Job code executed without unhandled exceptions
- Result computed and validated

**Database changes** (PostgreSQL):
```sql
UPDATE jobs 
SET status = 'COMPLETED', completed_at = NOW(), result = $1
WHERE id = $2 AND status = 'ACTIVE';
```

**Redis changes**:
```redis
-- Release lease lock (if still held)
DEL vantaq:lock:job:{job_id}

-- Emit event to stream
XADD vantaq:queue:{queue_id}:events job_completed $job_id $worker_id $result

-- Update worker heartbeat
HSET vantaq:worker:{worker_id} status "idle" last_heartbeat <now>
```

**Failure possibilities**:
- PostgreSQL write fails after Redis lock release → inconsistency handled by reconciliation
- Stream write fails → event lost; can be re-emitted from PostgreSQL state
- Worker crashes between execution and state update → lease expires, job re-claimed

**Recovery**: 
- If PostgreSQL update succeeds but Redis lock wasn't released, the lease will expire and another worker can claim the job. The new worker will see `COMPLETED` in PostgreSQL and skip.
- If Redis event emission fails, the job is still COMPLETED in PostgreSQL; the event can be replayed.

---

### 4. ACTIVE → FAILED (Execution Failure)

**Initiator**: Worker process when job execution throws an error

**Conditions**:
- Job code threw an exception (not caught)
- Error is classified as retryable (see Failure Classification)

**Database changes** (PostgreSQL):
```sql
UPDATE jobs 
SET 
    status = 'FAILED', 
    attempts = attempts + 1,
    error = $1,
    error_type = $2,
    completed_at = NOW()
WHERE id = $3 AND status = 'ACTIVE';
```

**Redis changes**:
```redis
-- Release lease lock
DEL vantaq:lock:job:{job_id}

-- Increment attempt counter in sorted set member metadata (if using secondary data)
-- Emit failure event
XADD vantaq:queue:{queue_id}:events job_failed $job_id $worker_id $error $attempts
```

**Failure possibilities**:
- Max attempts already reached → transition to DEADLETTER instead of ACTIVE
- Non-retryable error → immediate transition to FAILED (no retry)
- Worker crashes during failure handling → lease expires, job may be re-claimed

**Recovery**: 
- If `attempts < max_attempts`: Schedule retry (see Retry and Failure Recovery section)
- If `attempts >= max_attempts`: Move to dead-letter queue

---

### 5. ACTIVE → CANCELLED (Job Cancellation)

**Initiator**: API request or workflow control

**Conditions**:
- Requestor has cancellation permission for the job's queue/project
- Job is not currently running on a worker (or cancellation is best-effort)

**Database changes** (PostgreSQL):
```sql
UPDATE jobs 
SET status = 'CANCELLED', completed_at = NOW()
WHERE id = $1 AND status IN ('ACTIVE', 'WAITING');
```

**Redis changes**:
```redis
-- Release any held lease
DEL vantaq:lock:job:{job_id}

-- Remove from queue
ZREM vantaq:queue:{queue_id}:jobs <job_id>

-- Emit cancellation event
XADD vantaq:queue:{queue_id}:events job_cancelled $job_id $cancelled_by
```

**Failure possibilities**:
- Job already COMPLETED or FAILED → no-op, return success
- Lock not held → still remove from queue; idempotent operation
- Redis unavailable → cancellation recorded in PostgreSQL; reconciliation handles Redis sync

**Recovery**: Cancelling a FAILED job is a no-op. Cancelling a WAITING job removes it from the queue. Cancelling an ACTIVE job attempts to release the lease; the job may still complete on the worker side, but is marked CANCELLED in the database.

---

### 6. FAILED → ACTIVE (Retry Scheduling)

**Initiator**: Retry mechanism after backoff period

**Conditions**:
- `attempts < max_attempts`
- Exponential backoff delay has elapsed
- Error is classified as retryable

**Database changes** (PostgreSQL):
```sql
UPDATE jobs 
SET 
    status = 'WAITING',
    started_at = NULL,
    error = NULL,
    error_type = NULL,
    delay_until = NOW() + interval '1 second' * (2 ^ attempts)  -- exponential backoff
WHERE id = $1 AND status = 'FAILED' AND attempts < $2;
```

**Redis changes**:
```redis
-- Remove from current position and re-add with delayed score
ZREM vantaq:queue:{queue_id}:jobs <job_id>
ZADD vantaq:queue:{queue_id}:jobs <delay_until_timestamp> <job_id>
```

**Failure possibilities**:
- `attempts >= max_attempts`: Transition to DEADLETTER instead
- Concurrent retries from multiple processes → optimistic lock (`WHERE attempts < $2`)
- Redis failure: job stays FAILED in PostgreSQL; reconciliation re-schedules

**Recovery**: The `delay_until` score on the sorted set determines when the job becomes eligible for dequeuing again. Workers checking `ZRANGEBYSCORE ... -inf <now>` will pick up retries.

---

### 7. FAILED → DEADLETTER (Max Attempts Exceeded)

**Initiator**: Retry mechanism when `attempts >= max_attempts`

**Conditions**:
- Job has exhausted all retry attempts

**Database changes** (PostgreSQL):
```sql
UPDATE jobs 
SET status = 'DEADLETTER', 
    attempts = max_attempts,
    completed_at = NOW(),
    error = 'Exceeded max retry attempts (' || max_attempts || ')'
WHERE id = $1 AND status = 'FAILED' AND attempts >= $2;
```

**Redis changes**:
```redis
-- Move job to dead-letter sorted set
ZREM vantaq:queue:{queue_id}:jobs <job_id>
ZADD vantaq:queue:{queue_id}:deadletter <timestamp> <job_id>
```

**Failure possibilities**:
- Race condition with another retry → optimistic lock handles it
- Redis failure → job stays in PostgreSQL; reconciliation moves it later

**Recovery**: Dead-letter jobs are visible in the UI for manual inspection/replay. They are not automatically retried.

---

### 8. CANCELLED → [*] (Terminal State)

**Initiator**: System or API

**Conditions**: Job is in CANCELLED state

**Behavior**: No further transitions. Job record remains in PostgreSQL for audit purposes. Visible in UI as "cancelled".

---

## Lease & Concurrency Mechanism

### Job Claiming with Leases

To prevent multiple workers from simultaneously executing the same job:

1. **Claim**: Worker uses `SET NX PX` to acquire a lease on `vantaq:lock:job:{job_id}`
2. **Lease duration**: `LEASE_DURATION` milliseconds (default 60s)
3. **Renewal**: Worker periodically renews the lease with `EX` extension while executing
4. **Expiration**: If worker crashes or stops sending heartbeats, lease expires
5. **Release**: After job completion, `DEL` the lock key

### Multiple Workers Avoiding Simultaneous Claim

| Mechanism | Description |
|-----------|-------------|
| **Distributed lock** (`SET NX PX`) | Only one worker can acquire the lock per job ID |
| **Optimistic lock** (`UPDATE ... WHERE status = 'WAITING'`) | Only one worker's dequeue succeeds; others get row lock exception |
| **Sorted set ordering** | `ZRANGE` + `ZREM` is atomic; only the worker that removes the job gets it |
| **Lease renewal monitoring** | Heartbeat watchdog detects missed renewals and releases lease |

### Example: Atomic Claim Flow

Using the recommended Lua script (see Worker Architecture for full script):

```redis
-- Step 1: Get highest priority ready job
1. ZRANGEBYSCORE vantaq:queue:jobs -inf <now> LIMIT 0 1
2. Job ID is selected (Lua script ensures this is atomic)

-- Step 2: Atomic claim via Lua script (Lua script: SET lock BEFORE ZREM)
3. Script executes: SET lock_key <worker_id> NX PX 60000
4. If lock acquired: ZREM vantaq:queue:jobs {job_id}
5. If lock failed: Job stays in queue for other workers
6. Script returns job_id or nil

-- Step 3: Update PostgreSQL (outside Redis atomicity)
7. UPDATE jobs SET status='ACTIVE', started_at=NOW(), worker_id=$1 WHERE id=$2 AND status='WAITING'

-- Step 4: Execute job with lease renewal loop
8. While running: HSET vantaq:worker:{worker_id} last_heartbeat <now>
9. After completion: DEL vantaq:lock:job:{job_id}
```

**Critical ordering for at-least-once guarantee**:
- The Lua script acquires the lock FIRST (`SET NX PX`), THEN removes from queue (`ZREM`)
- If `SET` fails, the job remains in the queue - no job loss
- If `SET` succeeds but DB update later fails, reconciliation re-enqueues within 60s

---

## At-Least-Once vs Exactly-Once Delivery

### At-Least-Once Delivery (Vantaq's Guarantee)

**Vantaq guarantees at-least-once delivery**: Every enqueued job will be processed at least once, but **not** exactly once.

**Why not exactly-once?**
- True exactly-once requires distributed consensus or idempotent operations with global coordination
- Adds significant complexity and latency
- Not necessary for most background job use cases (idempotent job design is sufficient)

**How at-least-once is achieved**:
1. Job is enqueued in Redis + PostgreSQL
2. Worker claims job with lease
3. Worker executes job
4. Worker reports result (COMPLETED or FAILED)
5. Lease is released

**Potential duplicate execution scenarios**:
- Worker claims job, starts execution, crashes before result reporting
- Job is re-claimed by another worker
- Job executes again → potential duplicate result

**Mitigation strategies** (job-level):
- Design job functions to be **idempotent** (same result regardless of execution count)
- Use `job_id` as part of the operation; if already processed, return cached result
- For FAILED jobs, check if error already recorded before retrying
- Use `result` field in PostgreSQL to detect if a job already has a result

### Exactly-Once Execution (Not Guaranteed)

Vantaq does **not** guarantee exactly-once execution out of the box. Achieving it requires:

1. **Idempotent job design** at the application level
2. **Deduplication** based on job ID + attempt number
3. **Client-side tracking** of processed job IDs

**If exactly-once is required**, the application must:
1. Check `jobs.result IS NOT NULL` before executing
2. Implement deduplication cache (e.g., Redis SET `vantaq:processed:{job_id}`)
3. Make job functions idempotent

---

## Job Lifecycle Summary Table

| Transition | Trigger | DB Change | Redis Change | Guarantee |
|------------|---------|-----------|--------------|-----------|
| ENQUEUE → WAITING | API submit | INSERT job row | ZADD to queue | At-least-once |
| WAITING → ACTIVE | Worker dequeue | UPDATE status + started_at + worker_id | Lua: SET lock → ZREM | At-least-once |
| ACTIVE → COMPLETED | Successful exec | UPDATE status + result + completed_at | DEL lock + XADD event | At-least-once |
| ACTIVE → FAILED | Exception thrown | UPDATE status + error + attempts + completed_at | DEL lock + XADD event | At-least-once |
| ACTIVE → CANCELLED | Cancel request | UPDATE status + completed_at | DEL lock + ZREM + XADD event | At-least-once |
| FAILED → WAITING | Retry scheduled | UPDATE delay_until, reset attempts | ZREM + ZADD with delay score | At-least-once |
| FAILED → DEADLETTER | Max attempts exceeded | UPDATE status + attempts + completed_at | ZREM + ZADD to deadletter | At-least-once |
| WAITING → DELAYED | Schedule for future | UPDATE delay_until | ZADD with delay_until score | At-least-once |

---

## Failure Detection & Recovery

### Worker Crash Detection

1. **Heartbeat timeout**: If no heartbeat received within `HEARTBEAT_TIMEOUT` (30s), worker marked dead
2. **Lease expiry**: `SET NX PX` lock expires after `LEASE_DURATION` (60s)
3. **Monitoring alert**: Prometheus alert on missed heartbeats

### Job Recovery After Crash

1. Lease expires after 60s
2. Job returns to WAITING state in PostgreSQL (if it was ACTIVE)
3. Job re-enqueued in Redis during reconciliation
4. Available for another worker to claim

### Stalled Job Detection

- `started_at` is set when worker claims job
- If `NOW() - started_at > EXECUTION_TIMEOUT` (e.g., 5 minutes) and status is ACTIVE:
  - Consider job stalled
  - Release lease
  - Return job to WAITING state
  - Log warning

### Recovery After Redis Restart

1. Re-enqueue all non-completed jobs from PostgreSQL
2. Re-register worker heartbeats from PostgreSQL
3. Reset stream consumer groups
4. Verify consistency between PostgreSQL and Redis

### Reconciliation Process

A background job runs periodically (e.g., every 60 seconds) to:

1. **Check Redis → PostgreSQL**: For each job in Redis queue, verify PostgreSQL status matches
2. **Check PostgreSQL → Redis**: For each ACTIVE/FAILED job in PostgreSQL, verify it's in Redis
3. **Re-enqueue orphaned jobs**: Jobs in PostgreSQL but not in Redis are re-added
4. **Remove stale locks**: Locks in Redis for jobs that are COMPLETED/DEADLETTER in PostgreSQL are cleaned up
5. **Sync stream events**: Ensure Redis stream has events matching PostgreSQL state changes
