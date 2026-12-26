# Vantaq — Complete Project Audit

> **Audit Basis:** Direct inspection of source files, Prisma schema/migrations, Docker/CI configurations, and live verification runs. No application source code, schemas, or dependencies were modified during this audit.

---

## 1. Complete Feature Status Matrix

| Feature | Frontend | API | Backend | Database / Redis | Tests | Actual Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **User Registration & Login** | `app/register/page.tsx`, `app/login/page.tsx` | `POST /api/v1/auth/register`, `POST /api/v1/auth/login` | `authRoutes.ts`, `authService.ts` (bcrypt 12 rounds) | `User` model + Redis `refresh:<token>` | `auth.test.ts` (10/10), Playwright E2E | **COMPLETE** |
| **JWT & Refresh Token Rotation** | `libs/api.ts` (`refreshAccessToken`, `restoreSession`) | `POST /api/v1/auth/refresh-token`, `POST /api/v1/auth/logout` | `authService.ts` (`jti` UUID, `refreshInFlight` map, `TokenStore`) | Redis `refresh:<token>` with `setEx` TTL (fail-closed in prod) | `auth.test.ts`, live concurrent refresh test | **COMPLETE** |
| **CSRF Protection** | `libs/api.ts` (`X-CSRF-Token` on `/projects`) | `GET /api/v1/auth/csrf-token`, `csurf` on `/api/v1/projects` | `csrfMiddleware.ts` (`XSRF-TOKEN`) | Stateless double-submit cookie | `projects.test.ts` (403 without token) | **PARTIAL** (only mounted on `/api/v1/projects`) |
| **Project Management** | `app/dashboard/page.tsx`, `WorkflowList.tsx` | `GET/POST/PATCH/DELETE /api/v1/projects` | `projectController.ts`, `projectRoutes.ts` (`P2002` → `409`) | `Project` model (`slug` unique, `ownerId` FK) | `projects.test.ts` (7/7) | **COMPLETE** |
| **API Keys & RBAC** | None | None | None | `APIKey` model in `schema.prisma` (unused) | None | **MISSING** |
| **Job Submission & Idempotency** | `JobExplorer.tsx` (`useSubmitJob`) | `POST /api/v1/jobs/submit` | `submitJob.ts`, `queueCoordinator.ts` | Raw SQL `jobs` table + Redis `job_queue:waiting:*` | `submitJob.test.ts`, Playwright E2E | **COMPLETE** |
| **Priority Queues & Listing** | `JobExplorer.tsx`, `QueueStatsCard.tsx`, `QueueListing.tsx` | `GET /api/v1/queues/stats`, `/listing`, `/:priority` | `queueRoutes.ts`, `priorityQueue.ts` | Redis sorted sets per priority + raw SQL `jobs` | `priorityQueue.test.ts`, `queueCoordinator.test.ts` | **COMPLETE** |
| **Delayed Scheduling** | Status filter only (no delay input in UI) | No `scheduledAt`/`delay` parameter in `JobSubmissionSchema` | `DELAYED` enum exists | `JobStatus.DELAYED` | None | **PARTIAL** |
| **Job Cancel & Manual Retry** | `JobExplorer.tsx` (inline confirm cancel + retry) | `POST /api/v1/queues/jobs/:id/cancel`, `/retry` | `queueRoutes.ts` | Raw SQL `jobs` + `removeFromQueue` / `enqueueJob` | `jobsRoutes.test.ts` | **COMPLETE** |
| **Distributed Workers & Heartbeats** | `WorkerMonitor.tsx`, `WorkerStatsCard.tsx`, `WorkerDetail.tsx` | `GET /api/v1/workers/stats`, `/listing`, `/:id` | `worker.ts`, `workerEntrypoint.ts`, `workerRoutes.ts` | `Worker` table + Redis `worker:heartbeat:<id>` | `worker.test.ts`, `workerConcurrency.test.ts` | **COMPLETE** |
| **Lease Expiration & Generation Fencing** | Read-only status | `POST /api/v1/queues/recover`, `/reconcile` | `queueCoordinator.ts` (`WITH claimed AS ... generation + 1`) | `jobs.generation`, `lease_expires_at`, `job_attempts` | `processReliability.integration.test.ts` | **COMPLETE** |
| **Worker `releaseJob` Ownership Check** | N/A | N/A | `queueCoordinator.ts` (`releaseJob`) | Redis `job_queue:details:<id>` | None | **BROKEN** (compares `currentWorkerId` against `${pid}-${Date.now()}`) |
| **Dead-Letter Queues & Replay** | No dedicated DLQ UI | `GET /api/v1/jobs/dead-letters`, `/:id`, `POST /:id/replay` | `deadLetter.ts`, `routes.ts` | `dead_letter_jobs`, `dead_letter_replays` | `processReliability.integration.test.ts` | **PARTIAL** (backend complete, no frontend UI) |
| **Workflow DAG Orchestration** | `app/workflows/page.tsx`, `WorkflowList`, `WorkflowDetail`, `WorkflowDAG`, `WorkflowHistory` | `POST/GET /api/v1/workflows`, `/start`, `/pause`, `/resume`, `/cancel`, `/tasks`, `/history` | `workflowExecutor.ts`, `routes.ts` | `Workflow`, `workflow_executions`, `workflow_execution_tasks` | `workflowExecutor.test.ts`, `queueWorkflow.integration.test.ts` | **COMPLETE** |
| **Real-time Updates (WebSockets)** | 10s polling (`refetchInterval: 10_000`) | None | None | None | None | **MISSING** (polling used instead of WebSockets) |
| **Observability (Prometheus / Grafana)** | None | `GET /metrics` | `server.ts` (5 Prometheus gauges) | `getQueueStats()` | `curl` / manual | **PARTIAL** (Prometheus `/metrics` exists; no Grafana configs) |
| **Settings & Analytics Pages** | Theme toggle in `Sidebar` only | None | None | None | None | **MISSING** |

---

## 2. Severity-Classified Issues

### CRITICAL
1. **Dual Job Table Split (`"Job"` Prisma model vs raw SQL `jobs` table)**
   - **Location:** `prisma/schema.prisma` (`model Job`, `model JobAttempt`) vs `apps/api/src/jobs/submitJob.ts`, `queueCoordinator.ts`, `queueRoutes.ts`, `workerRoutes.ts`, `deadLetter.ts`.
   - **Explanation:** Prisma schema defines `Job` and `JobAttempt` models, but all runtime job/queue/DLQ code queries raw SQL tables `jobs` and `job_attempts` created by custom SQL migrations.
   - **Impact:** Any code using `prisma.job` reads/writes an empty table disconnected from live queue execution, and Prisma type safety is bypassed via `$queryRawUnsafe` / `$queryRaw`.
   - **Resolution:** Consolidate onto one canonical schema (map Prisma `Job` to `@@map("jobs")` or remove unused Prisma models).

### HIGH
2. **`releaseJob()` Ownership Check Always Fails**
   - **Location:** `apps/api/src/jobs/queueCoordinator.ts` (`releaseJob`, line ~125).
   - **Explanation:** `const myWorkerId = \`${process.pid}-${Date.now()}\`` generates a fresh timestamp and compares it to `detailData.currentWorkerId`, which will never match a previously claimed worker ID.
   - **Impact:** Manual or programmatic `releaseJob(jobId)` calls fail with `"Release job failed: job ... is claimed by worker ..."`.
   - **Resolution:** Accept `workerId` as a parameter to `releaseJob(jobId, workerId)` and compare against `detailData.currentWorkerId`.

3. **Worker Deployment Requires External Handler Module (`WORKER_HANDLER_MODULE`)**
   - **Location:** `apps/api/src/jobs/workerEntrypoint.ts`, `.env.example`.
   - **Explanation:** Out of the box, `WORKER_HANDLER_MODULE` is unset, so the Docker `worker` container registers and heartbeats with zero job handlers registered unless a custom JS module is mounted.
   - **Impact:** Jobs submitted via the UI (`type: "demo"`) stay `WAITING` unless a handler module is provided.
   - **Resolution:** Register built-in default/demo handlers or document mounting `WORKER_HANDLER_MODULE` in `docker-compose.yml`.

4. **Missing API Key & RBAC Enforcement**
   - **Location:** `prisma/schema.prisma` (`model APIKey`, `model User`), `apps/api/src/middleware/authMiddleware.ts`.
   - **Explanation:** `APIKey` exists in the database schema, but no routes or middleware validate `x-api-key` headers or user roles.
   - **Impact:** Programmatic machine-to-machine access without user JWTs is not supported.
   - **Resolution:** Implement `/api/v1/projects/:id/api-keys` CRUD + hashed key authentication middleware.

### MEDIUM
5. **No Frontend UI for Dead-Letter Queue Replay**
   - **Location:** `apps/frontend/` (backend endpoints exist at `/api/v1/jobs/dead-letters*`).
   - **Impact:** Operators must call the REST API directly to inspect or replay dead-lettered jobs.
   - **Resolution:** Add a DLQ tab/view in `JobExplorer` or `/dashboard`.

6. **CSRF Protection Only Mounted on `/api/v1/projects`**
   - **Location:** `apps/api/src/server.ts` (`app.use('/api/v1/projects', csrfProtection)`).
   - **Explanation:** `/api/v1/jobs/*`, `/api/v1/queues/*`, and `/api/v1/workflows/*` rely on `Authorization: Bearer` headers (safe against standard cookie-based CSRF) without `csurf`.
   - **Impact:** Acceptable for Bearer-only endpoints, but inconsistent with `projects`.
   - **Resolution:** Document Bearer-only CSRF exemption explicitly or enforce header presence.

7. **No WebSocket Server or Grafana Dashboards**
   - **Location:** `apps/` (absent).
   - **Explanation:** Real-time updates use 10s polling in React Query (`useWorkers.ts`), and monitoring consists of `GET /metrics` Prometheus text output without Grafana provisioning files.
   - **Resolution:** Either add WebSocket/SSE push + Grafana JSON dashboards, or update docs to reflect polling + Prometheus `/metrics`.

### LOW
8. **Root `lint` Script Is a Placeholder**
   - **Location:** `package.json` (`"lint": "echo 'No lint script configured'"`).
   - **Resolution:** Wire root `lint` to `pnpm --filter frontend run lint` and add ESLint to `apps/api`.

9. **Orphan `vantaq-pgadmin` Container in Local Docker**
   - **Location:** Local Docker engine (warning on `docker compose up`).
   - **Resolution:** Run `docker compose up -d --remove-orphans` when convenient.

---

## 3. Testing & Quality Audit

- **Root TypeScript (`pnpm run typecheck`):** Passed (`0` errors).
- **Frontend TypeScript (`apps/frontend`: `tsc --noEmit`):** Passed (`0` errors).
- **Frontend Production Build (`apps/frontend`: `pnpm run build`):** Passed (`next build`, 8/8 static pages).
- **API Unit & DB Tests (`apps/api`: `pnpm test`):** **12 passed (12) files | 259 passed (259) tests | 0 skipped | 0 failed** (when `DATABASE_URL` and `REDIS_URL` point to `docker-compose.integration.yml`). Without DB env vars, `auth.test.ts` and `projects.test.ts` fail/skip depending on setup.
- **Playwright E2E & Responsive (`apps/frontend`: `playwright test`):** **2 passed (2) | 0 failed** across `360px`, `390px`, `768px`, `1024px`, `1280px`, `1440px`, `1920px`.
- **Coverage Thresholds (`vitest.config.mts`):** Configured at `80%` for branches, functions, lines, statements; full `--coverage` run was not executed in this audit.

---

## 4. Overall Engineering Scores (1–10, Honest Assessment)

| Dimension | Score | Rationale |
| :--- | :---: | :--- |
| **Architecture** | **7.5 / 10** | Clean separation between Next.js frontend, Express API, worker process, Postgres, and Redis; docked for dual `Job`/`jobs` table split and missing WebSockets. |
| **Backend Engineering** | **8 / 10** | Strong Zod validation, parameterized SQL, clean error types (`P2002` → `409`), and modular route/service structure; minor `releaseJob` ownership bug. |
| **Distributed Systems** | **8 / 10** | Real atomic `UPDATE ... RETURNING` claiming, generation fencing, lease expiration, stale recovery, Redis/Postgres reconciliation, and idempotent DLQ replay. |
| **Database Design** | **6.5 / 10** | Good indexes and transactions on execution tables, but `prisma/schema.prisma` contains unused models (`Job`, `Queue`, `APIKey`) alongside raw SQL tables. |
| **Security** | **8 / 10** | `bcrypt` (12), `jti`-unique refresh rotation with concurrent in-flight dedup, fail-closed Redis `TokenStore` in prod, Helmet/CSP, rate limiting, ownership checks; missing RBAC/API keys. |
| **Frontend Engineering** | **8 / 10** | Next.js 16 App Router + TypeScript + TanStack Query; JWT `exp` pre-check prevents `401` bursts; docked for missing DLQ/Settings pages. |
| **UI/UX** | **8 / 10** | Clean infrastructure SaaS aesthetic, Light/Dark mode, zero horizontal overflow across `360px–1920px`, accessible forms and confirmation flows. |
| **Testing** | **7.5 / 10** | 259 passing API tests + Playwright E2E/responsive suite + integration suite; `ci.yml` runs full pipeline; coverage % not yet verified in CI. |
| **Performance** | **7.5 / 10** | Redis sorted sets for priority queues, connection pooling, standalone Next.js build; 10s polling instead of WebSockets adds mild overhead. |
| **DevOps** | **8 / 10** | Multi-stage Alpine Dockerfiles, non-root `vantaq` user, `docker-compose.yml` with healthchecks, `noeviction` Redis AOF, and GitHub Actions CI. |
| **Documentation** | **7 / 10** | Good existing `ARCHITECTURE.md` / `PHASE8_AUDIT.md`, now supplemented by these 6 verified audit documents. |
