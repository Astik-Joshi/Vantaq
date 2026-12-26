# Vantaq — API Reference Audit

All API v1 endpoints are served from `apps/api/src/server.ts` under `/api/v1` (except `/health`, `/health/ready`, `/metrics`, and `/api-docs`).

## 1. Infrastructure & Observability Routes

| Method | Path | Auth | Response | Notes |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/health` | None | `200 { success: true, data: { status: "ok", timestamp } }` | Liveness probe |
| `GET` | `/health/ready` | None | `200` (`ready`) / `503` (`degraded`) with `checks: { postgres, redis }` | Readiness probe |
| `GET` | `/metrics` | None | `200 text/plain; version=0.0.4` | 5 Prometheus gauges |
| `GET` | `/api-docs/` | None | `200` Swagger UI | Mounted before `notFoundHandler` |

## 2. Authentication & CSRF (`/api/v1/auth`)

| Method | Path | Auth / CSRF | Validation | Success Status | Error Statuses | Frontend Usage |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/auth/register` | Public / Exempt | `registerSchema` (Zod) | `201 { success, data: { user }, accessToken }` + `refreshToken` cookie | `400`, `409` | `app/register/page.tsx` |
| `POST` | `/api/v1/auth/login` | Public / Exempt | `loginSchema` (Zod) | `200 { success, data: { user }, accessToken }` + `refreshToken` cookie | `400`, `401`, `429` | `app/login/page.tsx` |
| `GET` | `/api/v1/auth/me` | Bearer JWT | — | `200 { success, data: { user } }` | `401`, `404` | API only |
| `POST` | `/api/v1/auth/refresh-token` | Cookie / Body | — | `200 { success, data: { accessToken, refreshToken } }` | `401`, `503` | `libs/api.ts` |
| `POST` | `/api/v1/auth/logout` | Optional | — | `200 { success: true, data: null }` | `503` | `libs/api.ts` |
| `GET` | `/api/v1/auth/csrf-token` | Public | — | `200 { success, data: { csrfToken, header } }` + `XSRF-TOKEN` cookie | `400` | `libs/api.ts` |

## 3. Projects (`/api/v1/projects`)

| Method | Path | Auth / CSRF | Ownership | Success Status | Error Statuses |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/projects` | Bearer + CSRF | `ownerId = userId` | `201 { success, data: { project } }` | `400`, `401`, `403`, `409` (`P2002`) |
| `GET` | `/api/v1/projects` | Bearer | `where: { ownerId: userId }` | `200 { success, data: { projects, pagination } }` | `401` |
| `GET` | `/api/v1/projects/:projectId` | Bearer | `ownerId === userId` | `200 { success, data: { project } }` | `401`, `404` |
| `PATCH` | `/api/v1/projects/:projectId` | Bearer + CSRF | `ownerId === userId` | `200 { success, data: { project } }` | `400`, `401`, `403`, `404` |
| `DELETE` | `/api/v1/projects/:projectId` | Bearer + CSRF | `ownerId === userId` | `204` | `401`, `403`, `404` |

## 4. Jobs & Dead-Letter Queues (`/api/v1/jobs`)

| Method | Path | Auth | Validation / Ownership | Success Status | Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/jobs/submit` | Bearer | `JobSubmissionSchema` | `201` (or `202` if `queueScheduled === false`) | Supports `idempotencyKey` per `submitted_by` |
| `GET` | `/api/v1/jobs/queue/listing` | Bearer | Scoped by `submitted_by` | `200` | Duplicate of `/api/v1/queues/listing` |
| `GET` | `/api/v1/jobs/:id` | Bearer | Scoped by `submitted_by` | `200` / `404` | Single job detail |
| `GET` | `/api/v1/jobs/dead-letters` | Bearer | Scoped by `submitted_by`, `page`/`limit` | `200` / `400` | No frontend UI yet |
| `GET` | `/api/v1/jobs/dead-letters/:id` | Bearer | Scoped by `submitted_by` | `200` / `404` | Includes `attempts` |
| `POST` | `/api/v1/jobs/dead-letters/:id/replay` | Bearer | `requestKey` regex + `submitted_by` | `202` / `400` / `404` / `409` | Transactional idempotent replay |

## 5. Queues (`/api/v1/queues`) & Workers (`/api/v1/workers`)

- `GET /api/v1/queues/stats`, `GET /api/v1/queues/listing`, `GET /api/v1/queues/:priority`, `POST /api/v1/queues/recover`, `POST /api/v1/queues/reconcile`, `POST /api/v1/queues/jobs/:id/retry`, `POST /api/v1/queues/jobs/:id/cancel` (all Bearer-authenticated; job actions scoped by `submitted_by`).
- `GET /api/v1/workers/stats`, `GET /api/v1/workers/listing`, `GET /api/v1/workers/:id` (all Bearer-authenticated; scoped to `Project.ownerId === req.user.userId`).

## 6. Workflows (`/api/v1/workflows`)

- `POST /api/v1/workflows`, `GET /api/v1/workflows`, `GET /api/v1/workflows/:id`, `POST /:id/start`, `POST /:id/cancel`, `POST /:id/pause`, `POST /:id/resume`, `GET /:id/tasks`, `GET /:id/history` (all Bearer-authenticated; `ownsWorkflow` verifies `Project.ownerId === userId`).

## 7. Contract Observations
1. **Inconsistent response shape for `accessToken`:** `POST /auth/login` and `/register` return `{ success, data: { user }, accessToken }` (top-level `accessToken`), while `POST /auth/refresh-token` returns `{ success, data: { accessToken, refreshToken } }` (nested under `data`). `apps/frontend/libs/api.ts` handles both (`envelope.accessToken || envelope.data?.accessToken`).
2. **Duplicate listing endpoints:** Both `GET /api/v1/jobs/queue/listing` and `GET /api/v1/queues/listing` exist; frontend uses `/api/v1/queues/listing`.
3. **Missing API Key endpoints:** `APIKey` model in `prisma/schema.prisma` has no routes.
