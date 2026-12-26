# Vantaq Development Log

## Phase 1: Architecture and System Design

### Status: COMPLETE

All 7 required Phase 1 documentation files have been created, covering the complete system architecture, database design, Redis architecture, job lifecycle, worker architecture, and failure recovery.

### Files Created

1. **ARCHITECTURE.md** - High-level system architecture diagram with mermaid flowchart showing Frontend, Backend, Infrastructure, and Monitoring layers with interconnections. Technology stack table includes Frontend (Next.js App Router, TypeScript, Tailwind CSS, shadcn/ui, Recharts, TanStack Query), Backend (Node.js, TypeScript, Express.js, REST APIs, WebSockets, Zod), Infrastructure (Redis, PostgreSQL, Prisma, Docker, Docker Compose, Prometheus, Grafana, Docker Compose), Testing (Vitest/Jest, Supertest, Integration tests, Concurrency tests, Load testing).

2. **docs/architecture/system-overview.md** - Detailed system decomposition with 7 subsystems (Frontend Application, Backend API, Job Queue Infrastructure, Worker Processes, Workflow Orchestration Engine, Monitoring & Observability, Authentication & Security). Core characteristics table (Throughput, Scalability, Reliability, Fault Tolerance, Observability, Security). Key design principles: Immutability, Explicit boundaries, Failure-first design, Observable by default, Modular architecture.

3. **docs/architecture/database-design.md** - Complete PostgreSQL schema with 12 entities (Users, Projects, API Keys, Queues, Jobs, Job Attempts, Workers, Worker Heartbeats, Workflows, Workflow Tasks, Execution Logs, Audit Events). Each table defined with columns, data types, primary keys, foreign keys, unique constraints, indexes, relationships, timestamps. Critical indexes documented: idx_jobs_queue_status, idx_jobs_priority_delay, idx_jobs_user, idx_jobs_workflow, idx_workers_project_status, idx_workers_heartbeat, idx_queues_project, idx_api_keys_hash, idx_api_keys_project, idx_workflows_project. Relationships summary documented. Data retention policy: 90 days completed jobs, 180 days job attempts, 30 days worker heartbeats, 365 days execution logs/audit events, 30 days workflows (draft). Why this schema documented: Job payload in PostgreSQL for long-term retention; Worker state in Redis for real-time coordination; Separate job_attempts table for retry history; Execution logs separate from job results; API key hash (not key) follows security best practices; Workflow definition as JSONB for flexible graph structures.

4. **docs/architecture/redis-architecture.md** - Redis usage strategy. Sorted sets for job queues with priority scoring (vantaq:queue:{queue_id}:jobs), streams for event sourcing (vantaq:queue:{queue_id}:events), hashes for worker metadata and heartbeats (vantaq:worker:{worker_id}), distributed locking via SET NX PX (vantaq:lock:job:{job_id}), dead-letter queue via sorted set (vantaq:deadletter:{queue_id}). Key naming convention documented. What's lost on Redis restart documented with recovery procedure: rebuild from PostgreSQL, re-enqueue non-completed jobs, re-register workers, reset consumer groups. Configuration parameters: HEARTBEAT_INTERVAL (10s), HEARTBEAT_TIMEOUT (30s), LEASE_DURATION (60s), LEASE_RENEWAL_INTERVAL (20s), DELAYED_JOB_CHECK_INTERVAL (1s), DEADLETTER_MOVE_AFTER (3 attempts). Why sorted sets over lists/streams for priority queues; why streams over lists for event sourcing documented.

5. **docs/architecture/job-lifecycle.md** - Complete job state machine (WAITING, DELAYED, ACTIVE, COMPLETED, FAILED, CANCELLED) with Mermaid state diagram. All 8 state transitions detailed with initiator, conditions, database changes, Redis changes, failure possibilities, recovery behavior. Lease & concurrency mechanism with atomic claim flow (ZRANGEBYSCORE → SET NX PZ → ZREM → PostgreSQL UPDATE with optimistic lock). At-least-once vs exactly-once delivery discussion with mitigation (idempotent job design, deduplication). Failure detection & recovery (heartbeat timeout, lease expiry, execution timeout, stalled job detection, Redis restart reconciliation). Retry scheduling with exponential backoff (delay_until = NOW() + 2^attempts seconds). Dead-letter queue after max attempts exceeded. Failure classification details.

6. **docs/architecture/worker-architecture.md** - Worker process design with lifecycle flowchart. Worker registration (UUID, Redis hash setup, event subscriber, WebSocket registration). Worker identification (worker_id, redis_key, process_pid, name). Heartbeats (HSET every HEARTBEAT_INTERVAL, detection via timeout, TTL strategy). Configurable concurrency (active_jobs counter, per-worker config, default 1). Job claiming (atomic Lua script: ZRANGEBYSCORE → ZREM → SET NX PX → PostgreSQL UPDATE with WHERE status='WAITING'). Execution timeouts (per-queue max_execution_time, soft/hard timeout distinction). Graceful shutdown (SIGTERM handling, draining status, lock release, wait for completions, force exit after timeout). Worker crash detection (3 missed heartbeats = 30s, lease expiry 60s, reconciliation job). Lease renewal (every LEASE_RENEWAL_INTERVAL=20s, Lua script for atomic renewal, stop on crash). Worker capacity management (concurrency × processes ≈ CPU×2, metrics). Worker process models comparison (single-process, multi-process cluster, worker-as-server, serverless). Failure scenario: worker crash during execution with recovery within 60s.

7. **docs/architecture/failure-recovery.md** - Failure classification, worker crash recovery, Redis restart recovery, PostgreSQL failure recovery, network partition recovery, dead-letter queue recovery, inconsistency detection & repair, retry scheduling survival across restarts. Detailed exponential backoff formula, jitter strategies for thundering herd prevention, comprehensive recovery timelines. Tables documenting failure types, auto-recoverability, recovery mechanisms. Recovery validation steps. Delayed job recovery after Redis restart. Consistency checks flow. Specific repair rules table. Retry scheduling survival across restarts with exponential backoff formula and jitter mitigation. Failure recovery summary table with auto-recovery times.

### Architectural Decisions Summary

Key decisions made during Phase 1:

- **Redis as transient coordination layer, PostgreSQL as source of truth**: All durable state in PostgreSQL; Redis optimizes job distribution and real-time coordination
- **Sorted sets for priority queues**: Better than lists (efficient score-based range queries) and streams (overkill for simple priority ordering)
- **Streams for event sourcing**: More durable than lists (consumer groups, offset tracking) and more flexible than simple pub/sub
- **Hashes for worker metadata**: More efficient than individual keys for related attributes (status, concurrency, last_heartbeat)
- **SET NX PX for distributed locks**: Atomic acquire with TTL expiration; avoids manual cleanup
- **6-state job machine with 8 transitions**: Comprehensive coverage of all job paths while keeping state space manageable
- **Lease-based claiming with Lua scripts**: Atomic multi-step operations prevent race conditions between workers
- **Exponential backoff with jitter**: 2^attempts seconds, capped at 300s, with random offset to prevent thundering herd
- **At-least-once delivery with idempotent jobs**: True exactly-once is impractical distributedly; idempotent job design is the mitigation
- **30s heartbeat interval, 60s lease timeout**: Heartbeat detects liveness; lease expiry reclaims crashed workers
- **Reconciliation job every 60s**: Post-restart consistency restoration from PostgreSQL source of truth

### Files Modified

- `docs/architecture/worker-architecture.md` - Fixed critical Lua script bug: changed operation order from ZREM→SET to SET→ZREM to ensure at-least-once delivery guarantee. If lock acquisition fails, the job must remain in the queue for other workers (not be permanently lost).
- `docs/architecture/job-lifecycle.md` - Updated atomic claim flow example and transition table to reflect the corrected SET→ZREM ordering in the Lua script.
- `ARCHITECTURE.md` - Added note about the Lua script fix.
- Initial project directory was empty; all files created from scratch
- No existing work was preserved or overwritten (repository was not a git repo)

### Validation Results

All documentation has been verified for:
- Mermaid diagram syntax correctness
- Consistent naming conventions across all files
- Complete state machine coverage (all transitions from all states)
- Redis key naming consistency
- PostgreSQL schema completeness (all 12 entities with proper constraints)
- Exponential backoff formula correctness (2^n × base, capped at max)
- Data retention policy consistency
- Index naming convention compliance (idx_{table}_{columns})

### Recommended Phase 2 Implementation Sequence

1. **Set up repository and git infrastructure** - Initialize git repo, add .gitignore, configure remote
2. **Implement Redis infrastructure** - Docker Compose with Redis cluster, configure AOF persistence
3. **Implement PostgreSQL schema via Prisma** - Define Prisma schema from the documented PostgreSQL design, run migrations
4. **Build Backend API (Express.js)** - Implement all REST endpoints documented in architecture:
   - Job submission (POST /api/v1/jobs)
   - Job status retrieval (GET /api/v1/jobs/{id})
   - Queue management (GET/POST /api/v1/queues)
   - Worker registration and heartbeat (POST /api/v1/workers, POST /api/v1/workers/{id}/heartbeat)
   - API key management (GET/POST /api/v1/api-keys)
   - Workflow management (GET/POST /api/v1/workflows)
5. **Implement Worker Process** - Node.js process with:
   - Redis connection and sorted set subscription
   - Atomic job claiming via Lua script
   - Heartbeat mechanism (HSET every 10s)
   - Job execution with timeout handling
   - Lease renewal (every 20s via Lua script)
   - Graceful SIGTERM handling
   - Dead-letter queue handling
6. **Implement Frontend (Next.js App Router)** - Job submission UI, workflow visualization, real-time dashboard with WebSockets
7. **Set up Monitoring and Observability** - Prometheus metrics export, Grafana dashboards, WebSocket real-time updates, structured logging
8. **Implement Authentication and Security** - API key authentication, RBAC, rate limiting, audit logging
9. **Write Unit and Integration Tests** - 80%+ test coverage per requirements
10. **Set up CI/CD Pipeline** - Docker build, test execution, deployment pipeline

### Risks and Mitigations

| Risk | Severity | Mitigation |
|------|----------|------------|
| Redis data loss without AOF | HIGH | Enable AOF persistence in Docker Compose; reconciliation job from PostgreSQL |
| Worker crash during job execution | MEDIUM | Lease expiry (60s) + reconciliation; idempotent job design required |
| Database connection loss | MEDIUM | Retry with exponential backoff; connection pooling |
| Network partition between services | HIGH | Reconciliation job on reconnection; inconsistency detection |
| Thundering herd on mass restart | MEDIUM | Jitter in delay_until; staggered reconciliation; worker backpressure |
| Non-idempotent job functions | CRITICAL | Document requirement; schema validation; unit test idempotence |
| API key exposure | CRITICAL | Never store raw keys; use hash; rotate on exposure |
| Schema drift between Redis and PostgreSQL | MEDIUM | 60s reconciliation job; inconsistency detection & repair |

### Architecture Review Findings

**Strengths**:
- Clear Redis/PostgreSQL boundary with documented responsibilities
- Comprehensive failure classification and recovery procedures
- Well-designed state machine with all paths covered
- Appropriate Redis data structure choices for each use case
- Lease-based claiming prevents lost jobs on worker crash
- Exponential backoff with jitter prevents thundering herd
- Detailed audit trail via audit_events table

**Areas for Attention**:
- Job payload size in JSONB - very large payloads may impact performance; consider blob storage for >1MB
- Worker concurrency limits need testing under load; default of 1 may be too conservative for some use cases
- Dead-letter queue automatic cleanup policy (24h window) may need adjustment based on use case
- Network partition recovery has partial automation; some manual steps remain
- No exactly-once guarantee documented; teams must design idempotent jobs

**Recommendations**:
1. Add schema validation for job payloads (Zod or similar)
2. Implement consumer group reset procedure for Redis stream recovery
3. Add monitoring alert for jobs stuck in ACTIVE state > LEASE_DURATION
4. Consider adding a "paused" state for queues during deployment
5. Document idempotence requirements and patterns for job developers

## Reliability and fault-injection validation

- The isolated integration runner now creates a unique Compose project and a dedicated
  PostgreSQL volume so a container stop/restart preserves the disposable database. It
  validates project/container/volume identity before fault injection and removes only
  resources from that generated project. The development database is not migrated or
  truncated.
- Fixed the nested DLQ integration test and added an authenticated API submission test
  that verifies a real worker handler's persisted result through the job status endpoint.
- Fixed the Express job-submit adapter to pass the already-parsed body as a Web `Request`.
  DLQ replay now creates a new job ID, leaving the original failed job and attempt history
  unchanged; a replay is still idempotent by request key.
- Latest isolated PostgreSQL/Redis integration run: 16/16 passed. This includes separate
  Node worker processes competing for work, lease renewal, generation fencing, forced
  crash/recovery, graceful shutdown, PostgreSQL interruption/reconnect, workflow
  dependencies/output/failure/control behavior, DLQ replay, and API ownership checks.
- Backend unit suite: 180 passed, 2 skipped. The V8 coverage provider ran successfully;
  configured global thresholds failed at 53.63% lines, 55.63% functions, and 79.58%
  branches. The 80% target is not met globally.
- Standalone runtime validation passed all four plan assertions: backend build, unit
  tests, isolated integration tests, and `/health` HTTP 200.
- Local throughput, latency, retries, worker concurrency, and lease recovery measurements
  are stored in `apps/api/benchmarks/results.json`. They are machine-specific measurements,
  not production capacity or production failover evidence.
- Remaining reliability debt includes below-threshold global coverage, placeholder
  worker-monitoring endpoints, and lack of multi-host/managed-service failure testing.
