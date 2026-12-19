# Failure Recovery

## Overview

This document describes Vantaq's approach to handling various failure scenarios. The system is designed for **at-least-once delivery** with automatic recovery mechanisms. True exactly-once execution is not guaranteed; instead, job functions should be designed to be idempotent.

## Failure Classification

Failures are classified by severity and recovery strategy:

| Failure Type | Category | Auto-Recoverable? | Recovery Mechanism |
|-------------|----------|-------------------|-------------------|
| Worker heartbeat miss | Transient | Yes | Reconciliation job re-enqueues jobs |
| Lease expiry | Transient | Yes | Job returns to WAITING state |
| Worker process crash | Transient | Yes | Other workers claim job |
| Database connection loss | Transient | Yes | Retry with exponential backoff |
| PostgreSQL partition | Severe | No | Manual intervention required |
| Redis loss | Transient | Yes | Rebuild from PostgreSQL |
| Network partition | Severe | Partial | Split-brain handling |
| Disk full | Severe | Yes (if graceful) | Block new jobs, alert operators |
| Unhandled exception in job | Application | Yes (if retryable) | Retry with backoff, or dead-letter |

---

## 1. Worker Crash Recovery

### Scenario: Worker process exits unexpectedly (crash, OOM, kill)

**Timeline**:
- **T+0s**: Worker process terminates unexpectedly
- **T+10s**: 3rd heartbeat interval missed (no `HSET last_heartbeat`)
- **T+30s**: Heartbeat timeout detected by monitoring/reconciliation
- **T+60s**: Lease expires (`SET NX PX` TTL); job returns to WAITING
- **T+61s**: Job re-enqueued in Redis sorted set
- **T+62s**: Available worker claims the job

### Recovery Steps (Automatic)

1. **Background reconciliation job** (runs every 60s):
   ```sql
   -- Find ACTIVE jobs owned by crashed worker
   SELECT id, payload, queue_id FROM jobs 
   WHERE worker_id = $1 AND status = 'ACTIVE';
   
   -- For each job, return it to WAITING state
   UPDATE jobs 
   SET status = 'WAITING', 
       started_at = NULL, 
       worker_id = NULL,
       completed_at = NULL,
       error = NULL,
       error_type = NULL
   WHERE worker_id = $1 AND status = 'ACTIVE';
   ```
   
2. **Release Redis lock** (lease TTL already handled):
   ```redis
   -- Lock expires after LEASE_DURATION (60s) automatically
   -- No explicit DEL needed; TTL handles it
   ```

3. **Re-enqueue job in Redis**:
   ```redis
   ZADD vantaq:queue:{queue_id}:jobs <original_priority_score> <job_id>
   ```

4. **Update worker status** (if worker process still referenced):
   ```redis
   HSET vantaq:worker:{crashed_worker_id} status "offline"
   ```

5. **Emit recovery event**:
   ```redis
   XADD vantaq:queue:{queue_id}:events worker_recovered 
        $ crashed_worker_id <timestamp>
   ```

### If Multiple Workers Crash Simultaneously

- All their ACTIVE jobs return to WAITING state simultaneously
- Job priority ordering preserved in Redis sorted set
- Available workers (or newly started workers) claim jobs based on priority
- No data loss; at-least-once guarantee maintained

### Recovery Validation

After recovery completes:
- No ACTIVE jobs should reference a non-existent or offline worker
- All previously ACTIVE jobs should be in WAITING or COMPLETED state
- Queue depth should increase by the number of recovered jobs
- Monitoring alert `vantaq_worker_health` should clear

---

## 2. Redis Restart Recovery

### Scenario: Redis server restarts (planned maintenance or crash)

### Lost State on Redis Restart

| Data Type | Recoverable? | Recovery Strategy |
|-----------|-------------|-------------------|
| Job queue sorted sets | **Yes** | Rebuild from PostgreSQL `jobs` table |
| Worker heartbeat state | **Yes** | Re-sync from PostgreSQL `workers` table |
| In-flight job leases | **Yes** (partial) | Check PostgreSQL job status |
| Redis Streams events | **Partial** | Reset consumer groups; re-emit from PG |
| Queue paused state | **Yes** | Re-read from PostgreSQL `queues` table |

### Recovery Procedure

**Step 1: Post-startup reconciliation script**

On Redis startup (or as a background job), run:

```sql
-- 1. Re-enqueue all non-completed jobs
INSERT INTO temp_jobs (job_id, payload, priority, queue_id, status)
SELECT id, payload, priority, queue_id, status
FROM jobs 
WHERE status != 'COMPLETED' AND status != 'DEADLETTER';

-- 2. For each job, add to Redis sorted set
FOREACH job IN temp_jobs LOOP
    ZADD vantaq:queue:{job.queue_id}:jobs <job.priority> <job.job_id>;
END LOOP;

-- 3. Re-register worker heartbeats
FOREACH worker IN (SELECT * FROM workers WHERE is_active = true) LOOP
    HSET vantaq:worker:{worker.id}
      status "idle"
      concurrency <worker.concurrency>
      last_heartbeat <now>
      connected_at <worker.connected_at>;
END LOOP;

-- 4. Reset stream consumer groups
-- (Each worker re-subscribes on connection)
```

**Step 2: Verify consistency**

Run reconciliation checks:
```sql
-- Jobs in PostgreSQL but not in Redis
SELECT j.id FROM jobs j
LEFT JOIN (
    SELECT DISTINCT jsonb_extract_path_text(payload, 'id')::uuid as job_id
    FROM redis_snapshot -- pseudo-table for verification
) r ON j.id = r.job_id
WHERE r.job_id IS NULL 
  AND j.status IN ('ACTIVE', 'FAILED', 'WAITING');

-- Workers in PostgreSQL but not registered in Redis
SELECT w.id FROM workers w
LEFT JOIN (
    SELECT jsonb_extract_path_text(data, 'redis_worker_id')::varchar as wid
    FROM redis_worker_registrations
) r ON w.id = r.wid
WHERE r.wid IS NULL AND w.is_active = true;
```

**Step 3: Alert on inconsistencies**

If any jobs or workers are missing from Redis after recovery:
- Fire Prometheus alert `vantaq_redis_postgresql_inconsistency`
- Log detailed report
- Optionally auto-recover or require manual intervention

### Delayed Job Recovery After Redis Restart

Delayed jobs use `delay_until` as the sorted set score. After restart:

1. All jobs are re-added to the sorted set with their original scores
2. Workers checking `ZRANGEBYSCORE -inf <now>` will pick up jobs whose `delay_until` has passed
3. Jobs with `delay_until > now` remain in the sorted set until their turn
4. No special handling needed; the sorted set score persists correctly across Redis restarts **if** the data was persisted (Redis RDB/AOF)

**Critical note**: If Redis loses data (no AOF, only memory), delayed job timing information is lost. The PostgreSQL `delay_until` field serves as the source of truth, and the reconciliation job re-creates the delayed scheduling.

---

## 3. PostgreSQL Failure Recovery

### Scenario: PostgreSQL database restart or failover

### Lost State on PostgreSQL Failure

| Data Type | Recoverable? | Recovery Strategy |
|-----------|-------------|-------------------|
| All job records | **Yes** (if Redis has data) | Redis holds transient state; re-sync from Redis |
| Job execution results | **Partial** | Check Redis; if missing, job must re-execute |
| Worker metadata | **Yes** | Always persisted in PostgreSQL |
| Queue configurations | **Yes** | Always persisted |
| API keys | **Yes** | Always persisted |
| Audit events | **Yes** | Always persisted |

### Failover Recovery Procedure

1. **Promote standby PostgreSQL** (if using streaming replication)
2. **Update application connection strings** to point to new primary
3. **Run reconciliation job** (see Redis Restart Recovery, Step 1)
4. **Verify job state consistency** between Redis and new PostgreSQL
5. **Resume normal operations**

### Point-in-Time Recovery (PITR)

If PostgreSQL suffers catastrophic data loss:

1. **Restore from latest backup**
2. **Apply WAL (Write-Ahead Log) replay** to point just before failure
3. **Run reconciliation** to sync Redis state
4. **Verify job state integrity**
5. **Resume operations**

**Note**: PITR restores PostgreSQL state; Redis state must be independently reconciled.

---

## 4. Network Partition Recovery

### Scenario: Network split between application servers and Redis/PostgreSQL

#### Partition: App ↔ Redis

**Behavior**:
- Application can still write to PostgreSQL (source of truth)
- Job submission continues (writes to PostgreSQL, then attempts Redis enqueue)
- If Redis is unreachable, job enqueue fails; application retries
- Queues appear empty to workers (they can't read from Redis)

**Recovery**:
1. Redis reconnects
2. Background reconciliation re-enqueues missed jobs from PostgreSQL
3. Workers reconnect and resume normal operation

#### Partition: App ↔ PostgreSQL

**Behavior**:
- Application can still read/write Redis (transient state only)
- Job submission fails (no persistent record)
- Existing jobs in Redis may become orphaned (no PostgreSQL twin)
- Workers can still dequeue from Redis, but jobs have no persistent record

**Recovery**:
1. PostgreSQL reconnects
2. Reconciliation identifies orphaned Redis jobs
3. Either:
   a. Delete orphaned Redis jobs (if no PG record), or
   b. Create PostgreSQL records for existing Redis jobs

#### Partition: Redis ↔ PostgreSQL

**Behavior**:
- Application can write to both independently
- **Inconsistency risk**: Job enqueued in Redis but not PostgreSQL, or vice versa
- Workers may see different state from each source

**Recovery**:
1. Reconciliation job runs to align both stores
2. Missing Redis entries → re-enqueue from PostgreSQL
3. Missing PostgreSQL entries → create from Redis (if identifiable) or flag for manual review
4. Audit log records all inconsistencies found

---

## 5. Dead-Letter Queue Recovery

### Scenario: Jobs that have exceeded max retry attempts

### Dead-Letter Queue (DLQ) Structure

- **Redis key**: `vantaq:queue:{queue_id}:deadletter` (sorted set)
- **Member**: Job ID
- **Score**: Timestamp when job was moved to DLQ

### Manual Replay from DLQ

**Conditions for replay**:
1. Operator reviews DLQ job via UI or API
2. Determines error is fixed and retry is safe
3. API call: `POST /api/v1/jobs/{job_id}/retry-from-dlq`

**Replay flow**:
1. Move job from DLQ back to main queue:
   ```redis
   ZREM vantaq:queue:{queue_id}:deadletter <job_id>
   ZADD vantaq:queue:{queue_id}:jobs <original_priority> <job_id>
   ```
2. Reset job state in PostgreSQL:
   ```sql
   UPDATE jobs 
   SET status = 'WAITING',
       attempts = 0,
       error = NULL,
       error_type = NULL,
       delay_until = NULL,
       started_at = NULL,
       completed_at = NULL,
       result = NULL
   WHERE id = $1;
   ```
3. Job becomes available for normal claiming

### Automatic DLQ Processing

**Nightly cleanup job**:
1. Inspect DLQ jobs older than 24 hours
2. If error message indicates "transient error" (network, timeout):
   - Move job back to main queue with retry
3. If error message indicates "permanent error" (validation, permission):
   - Keep in DLQ; notify operators
4. Log statistics for DLQ analysis

---

## 6. Inconsistency Detection & Repair

### Regular Consistency Checks

A background job runs every 60 seconds to detect and auto-repair inconsistencies:

```mermaid
flowchart TD
    A every 60s --> B{Check Redis→PostgreSQL}
    B -->|Job in Redis, wrong status in PG| C[Update PG status]
    B -->|Job in PG, missing from Redis| D[Re-enqueue in Redis]
    B -->|Lock held in Redis, job COMPLETED in PG| E[Release lock, mark COMPLETED]
    B -->|No issues| F{Check PostgreSQL→Redis}
    F -->|Orphaned Redis job| G[Delete from Redis]
    F -->|No issues| H[Sleep until next cycle]
```

### Specific Repair Rules

| Inconsistency Type | Detection Rule | Auto-Repair | Manual Review Required |
|-------------------|---------------|-------------|-----------------------|
| Redis job not in PG | Job in Redis sorted set but status != 'COMPLETED' in PG | Re-enqueue job (if not COMPLETED) | If COMPLETED: verify result, then delete Redis entry |
| PG job not in Redis | Job in PG with status ACTIVE/FAILED but not in Redis sorted set | Re-add to Redis with original priority | If status DEADLETTER: verify, then delete Redis entry if present |
| Lock held but job COMPLETED | Redis lock key exists but job COMPLETED in PG | DEL lock key | None needed; idempotent |
| Worker offline but job ACTIVE | Worker marked offline in Redis, job still ACTIVE in PG | Return job to WAITING, clear worker reference | None needed; automatic |
| Stream event gap | Redis stream missing events that PG says occurred | Re-emit events from PG state | Analyze event importance first |

### Inconsistency Reporting

When auto-repair is insufficient, the system:

1. **Logs the inconsistency** with full context (job IDs, states, timestamps)
2. **Fires Prometheus alert** `vantaq_inconsistency_detected`
3. **Emits event** to `#vantaq-admin` Slack/WebSocket channel
4. **Records in audit_events** table for traceability
5. **Requires operator action** if not auto-repaired within 24h

---

## 7. Retry Scheduling Survival Across Restarts

### Exponential Backoff Formula

Retry delay (seconds) after attempt `n`:

```
delay = min(2^n × base, max_delay)
```

Where:
- `base` = 1 second (default)
- `max_delay` = 300 seconds (5 minutes, cap)

**Example delays**:
| Attempt (n) | Delay (seconds) |
|-------------|-----------------|
| 1 (first retry) | 2s (2^1 × 1) |
| 2 | 4s (2^2 × 1) |
| 3 | 8s |
| 4 | 16s |
| 5 | 32s |
| 6 | 64s |
| 7 | 128s |
| 8 | 256s |
| 9+ | 300s (capped) |

### Survival Across Redis Restart

The exponential backoff state is stored in **PostgreSQL** `jobs` table, not in Redis:

| Field | Purpose |
|-------|---------|
| `attempts` | Current retry attempt count |
| `delay_until` | When job becomes eligible for re-dequeue |
| `status` | Current job status (FAILED, WAITING, etc.) |

**After Redis restart**:
1. Reconciliation re-adds all jobs to Redis sorted set
2. Jobs with `delay_until <= NOW()` are immediately available
3. Jobs with `delay_until > NOW()` remain in sorted set with original score
4. Workers checking `ZRANGEBYSCORE -inf <now>` pick up eligible jobs

**The backoff timer survives restarts** because `delay_until` and `attempts` are in PostgreSQL, which is the durable store.

### Preventing Thundering Herd on Recovery

After a mass restart (e.g., full cluster restart), many jobs may have `delay_until` at the same time, causing a thundering herd when they all become eligible simultaneously.

**Mitigation strategies**:
1. **Jitter**: Add random offset to `delay_until`
   ```sql
   UPDATE jobs SET delay_until = NOW() + (interval '1 second' * (2 ^ attempts)) 
     + (random() * interval '5 second')
   WHERE status = 'FAILED' AND attempts < max_attempts;
   ```
2. **Staggered recovery**: Reconciliation job processes jobs in batches, not all at once
3. **Worker backpressure**: Workers signal capacity; queue depth absorbs spikes

---

## Failure Recovery Summary

| Failure Scenario | Auto-Recovery | Manual Intervention Required | Estimated Recovery Time |
|-----------------|--------------|------------------------------|------------------------|
| Worker crash | Yes (within 60s) | No | 60-90 seconds |
| Redis restart | Yes (reconciliation) | No (if AOF enabled) | 30-120 seconds |
| PostgreSQL restart | Yes (with PITR) | Yes (if data loss) | 5-30 minutes (depends on backup) |
| Network partition | Partial | Yes (if split-brain) | Minutes to hours |
| Job execution error | Yes (retry with backoff) | Yes (if max attempts exceeded) | Seconds to hours |
| Data center outage | No | Yes (disaster recovery) | Depends on DR plan |
| Cognitive failure (bug in recovery) | Unknown | Yes (hotfix + data recovery) | Variable |

**Core principle**: The system preserves durability in PostgreSQL; Redis is a performance layer that can be rebuilt. All recovery procedures are designed to be automatic where possible, with clear audit trails for manual intervention when needed.
