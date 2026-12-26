# Vantaq Reliability Status and Technical Debt

## Verified implementation

- PostgreSQL is the durable job/workflow state store; Redis is rebuildable queue coordination.
- Job delivery is **at-least-once**, not exactly-once. Handler side effects must be idempotent.
- Job attempts record worker, generation, outcome, timestamps, and errors. PostgreSQL generation checks reject stale worker completion.
- Exhausted jobs have durable, owner-scoped dead-letter records. Replay creates a new job ID and preserves the original failed job and attempt history.
- Workflow tasks are queued as real jobs. Dependencies, task outputs, concurrency limits, failure policy, controls, and execution recovery are covered by PostgreSQL/Redis integration tests.
- Integration tests use real separate PostgreSQL and Redis services and separate Node worker processes. The PowerShell runner gives each run a unique Compose project and removes only that project's disposable volume.

## Latest measured validation

- Backend unit suite: 180 passed, 2 skipped; the skipped cases are existing database-dependent tests when the suite is run with an intentionally unreachable disposable database.
- Real integration suite: 16 passed across queue/workflow, process reliability, API ownership, and authenticated-API-to-worker lifecycle tests.
- Backend and frontend TypeScript checks, backend build, frontend production build, Prisma validation, and development/integration Compose configuration validation passed.
- Standalone runtime plan: 4/4 assertions passed (backend build, backend unit suite, isolated integration suite, and HTTP `/health` status 200).
- V8 coverage ran with Node 20.17.0 and Vitest 1.6.1. The runner completed; `pnpm test:coverage` exits non-zero because configured global thresholds are not met. Measured totals: 53.63% statements/lines, 55.63% functions, and 79.58% branches.
- Selected unit-coverage line results: `queueCoordinator.ts` 92.38%, `submitJob.ts` 92.56%, `workflowExecutor.ts` 81.47%, `worker.ts` 76.38%, and `deadLetter.ts` 16.35%. These are measured results, not an 80% overall coverage claim.
- A coverage-enabled real integration run measured lines/statements: `queueCoordinator.ts` 86.71%, `deadLetter.ts` 87.42%, `worker.ts` 80.20%, and `workflowExecutor.ts` 72.09%. Integration-only global coverage was 35.99%; it is not combined with unit coverage.
- Benchmark measurements in `benchmarks/results.json` (12th Gen Intel Core i5-12450H, 12 logical CPUs, 15.71 GiB RAM, Node 20.17.0, PostgreSQL 15, Redis 7): 100-job/2-worker throughput 22.48 completed jobs/s; 500-job/4-worker throughput 63.89 jobs/s; 1,500-job/4-worker throughput 72.86 jobs/s. Queue-wait p50/p95/p99 was 2,265/4,275/4,432 ms, 3,721/6,681/6,969 ms, and 9,976/17,878/18,516 ms respectively. Execution p50/p95/p99 was 12.249/23.053/27.359 ms, 14.775/23.293/55.962 ms, and 8.784/17.912/23.934 ms. Recovery of 100 expired leases per sample (5 samples) measured p50/p95/p99 1,035.938/1,904.073/1,904.073 ms, or 96.53 recovered jobs/s at the median. These are local measurements, not production capacity guarantees.

## Remaining technical debt

1. **Coverage breadth:** Global coverage remains below the configured 80% thresholds. Expand meaningful tests for authentication, workflow routes, worker entrypoint/shutdown paths, and dead-letter service edge cases. Do not lower thresholds or exclude uncovered business logic.
2. **Production-like failure testing:** The integration suite exercises local Docker services and process restarts, but does not establish behavior under production network partitions, multi-host scheduling, sustained load, or managed-service failover.
3. **Worker monitoring API:** Worker listing/detail routes still return placeholder process information rather than a durable, cluster-wide worker registry.
4. **Operations and retention:** Define and test retention policies for completed jobs, attempt history, dead letters, and workflow execution history. Define operational alerting and DLQ replay limits.
5. **Application recovery policy:** PostgreSQL recovery is verified through worker-process retry/reconciliation. Production deployments still need explicit connection-pool, outage-duration, and operator recovery runbooks.
6. **Benchmark breadth:** The local harness records submission/processing throughput, worker concurrency, queue/execution/end-to-end latency, retry overhead, and lease recovery. It does not characterize multi-host networking or production-sized datasets.

## Running verification

```powershell
# Unit tests; the endpoint is intentionally non-existent to avoid the development database.
$env:DATABASE_URL = 'postgresql://unit:unit@127.0.0.1:59999/vantaq_unit_no_db'
pnpm test
pnpm test:coverage

# Starts uniquely named, isolated PostgreSQL and Redis services; applies migrations only there.
powershell -ExecutionPolicy Bypass -File scripts/test-integration.ps1

# Same isolated tests, then measured benchmark matrix and recovery benchmark.
powershell -ExecutionPolicy Bypass -File scripts/test-integration.ps1 -Benchmarks
```

The integration runner uses fixed loopback host ports `55432` and `56379`; do not run two instances simultaneously. It refuses to reuse a named Compose project and removes only resources belonging to its newly generated project.
