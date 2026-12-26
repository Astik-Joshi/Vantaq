# Vantaq — Feature Reference

Each feature below documents the **actual verified implementation** across Frontend, API, Backend, Database, and Redis.

## 1. Authentication & Session Management
- **Purpose:** User registration, credential login, short-lived JWT access tokens, and rotating HttpOnly refresh tokens.
- **Frontend:** `app/login/page.tsx`, `app/register/page.tsx`, `components/providers/AuthProvider.tsx`, `ProtectedRoute.tsx`, `libs/api.ts`.
- **API:** `POST /api/v1/auth/register`, `POST /api/v1/auth/login`, `GET /api/v1/auth/me`, `POST /api/v1/auth/refresh-token`, `POST /api/v1/auth/logout`, `GET /api/v1/auth/csrf-token`.
- **Backend:** `apps/api/src/services/authService.ts` (`bcrypt` 12 rounds, `jti` UUID on refresh tokens, `refreshInFlight` concurrency map, `replacedBy` grace handling).
- **Database / Redis:** `User` table in PostgreSQL; `refresh:<token>` JSON records in Redis (`setEx`, fail-closed `503` in production if Redis is down).
- **Status:** **COMPLETE**.

## 2. Project Management
- **Purpose:** Multi-tenant namespace isolation for workflows and workers.
- **Frontend:** Inline project creator on `app/dashboard/page.tsx` and `components/workflows/WorkflowList.tsx`.
- **API:** `POST/GET/PATCH/DELETE /api/v1/projects` (CSRF-protected).
- **Backend:** `apps/api/src/controllers/projectController.ts` (enforces `ownerId === userId`, maps Prisma `P2002` to `409 Conflict`).
- **Database:** `Project` table (`slug` unique).
- **Status:** **COMPLETE**.

## 3. Job Submission, Priority Queues & Execution
- **Purpose:** Submit typed jobs with priority (`CRITICAL`, `HIGH`, `NORMAL`, `LOW`), optional `idempotencyKey`, retry/cancel controls.
- **Frontend:** `components/jobs/JobExplorer.tsx`, `components/queues/QueueStatsCard.tsx`, `components/queues/QueueListing.tsx`.
- **API:** `POST /api/v1/jobs/submit`, `GET /api/v1/jobs/queue/listing`, `GET /api/v1/jobs/:id`, `GET /api/v1/queues/stats`, `GET /api/v1/queues/listing`, `GET /api/v1/queues/:priority`, `POST /api/v1/queues/jobs/:id/retry`, `POST /api/v1/queues/jobs/:id/cancel`, `POST /api/v1/queues/recover`, `POST /api/v1/queues/reconcile`.
- **Backend / Redis:** `submitJob.ts`, `queueCoordinator.ts`, `priorityQueue.ts`. Redis sorted sets `job_queue:waiting:{critical,high,normal,low}` + `job_queue:details:<id>`.
- **Status:** **COMPLETE** (note: `releaseJob()` in `queueCoordinator.ts` has an ownership bug when called directly).

## 4. Distributed Workers & Heartbeats
- **Purpose:** Horizontally scalable worker processes with configurable concurrency, PostgreSQL + Redis heartbeats, lease expiration (`60s`), and generation fencing.
- **Frontend:** `components/workers/WorkerMonitor.tsx`, `WorkerStatsCard.tsx`, `WorkerListing.tsx`, `WorkerDetail.tsx`.
- **API:** `GET /api/v1/workers/stats`, `GET /api/v1/workers/listing`, `GET /api/v1/workers/:id`.
- **Backend:** `worker.ts`, `workerEntrypoint.ts`, `workerRoutes.ts` (derives `online`/`idle`/`busy`/`unhealthy`/`offline` using `45s` stale threshold).
- **Status:** **COMPLETE** (requires `WORKER_HANDLER_MODULE` to execute custom job types).

## 5. Dead-Letter Queue (DLQ) & Idempotent Replay
- **Purpose:** Capture exhausted jobs and allow idempotent replay via `requestKey`.
- **API:** `GET /api/v1/jobs/dead-letters`, `GET /api/v1/jobs/dead-letters/:id`, `POST /api/v1/jobs/dead-letters/:id/replay`.
- **Backend / DB:** `deadLetter.ts` (`FOR UPDATE` row lock + `dead_letter_replays` unique `request_key`).
- **Frontend:** **MISSING** (no UI view yet).
- **Status:** **PARTIAL**.

## 6. Workflow DAG Orchestration
- **Purpose:** Define and execute multi-task DAG workflows with cycle detection, dependency resolution, pause/resume/cancel, and execution history.
- **Frontend:** `app/workflows/page.tsx`, `WorkflowList.tsx`, `WorkflowDetail.tsx`, `WorkflowDAG.tsx`, `WorkflowHistory.tsx`.
- **API:** `POST/GET /api/v1/workflows`, `GET /api/v1/workflows/:id`, `POST /:id/start|pause|resume|cancel`, `GET /:id/tasks`, `GET /:id/history`.
- **Backend / DB:** `workflowExecutor.ts` (`Workflow`, `workflow_executions`, `workflow_execution_tasks`).
- **Status:** **COMPLETE**.
