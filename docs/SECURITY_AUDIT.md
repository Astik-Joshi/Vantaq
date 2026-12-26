# Vantaq — Security Audit

## 1. Authentication & Token Lifecycle
- **Password Hashing:** `bcrypt.hash(password, 12)` on registration (`authService.ts`); constant-time `bcrypt.compare` on login. Passwords are never returned in API responses (`getMe` uses explicit Prisma `select`).
- **Access Tokens:** Short-lived JWT (`JWT_ACCESS_EXPIRES_IN`, default `15m`) signed with `JWT_SECRET` (enforced `>= 32` chars in `env.ts`).
- **Refresh Tokens:** Signed with `JWT_REFRESH_SECRET` (`>= 32` chars) + `jti: crypto.randomUUID()` to prevent same-second token collisions. Stored in HttpOnly `refreshToken` cookie (`sameSite: 'strict'`, `secure: csrfCookieSecure`).
- **Concurrent Refresh Protection:**
  - Server-side: `refreshInFlight` Map deduplicates simultaneous refresh calls for the same token; `replacedBy` grace lookup prevents valid concurrent callers from receiving spurious `401`s.
  - Client-side: `refreshPromise` deduplicates parallel `401` retries in `libs/api.ts`, and `restoreSession()` validates `exp` before firing protected dashboard queries.
- **Session Persistence:** `TokenStore` uses the shared `redisClient` (`setEx` with TTL). In `NODE_ENV === 'production'`, missing/disconnected Redis throws `503 ServiceUnavailableError` (fail-closed, no silent in-memory fallback).

## 2. CSRF, CORS, Headers & Rate Limiting
- **CSRF (`csrfMiddleware.ts`):** Uses `csurf` double-submit cookie (`XSRF-TOKEN`, `sameSite: 'strict'`, `httpOnly: false`, `secure: csrfCookieSecure`). **Mounted only on `/api/v1/projects`**. Auth routes use HttpOnly refresh cookies; job/queue/workflow routes rely on `Authorization: Bearer` headers.
- **CORS (`server.ts`):** Strict allowlist parsed from `CORS_ORIGIN` (comma-separated URLs validated by Zod in `env.ts`) with `credentials: true`.
- **Security Headers:** `helmet` enabled with `script-src: 'self'` and `style-src: 'self' 'unsafe-inline'`.
- **Rate Limiting (`express-rate-limit`):**
  - Global `/api/v1/`: `1000` requests / 15 min per IP.
  - `/api/v1/auth/login` & `/register`: `10` failed attempts / 15 min per IP (`skipSuccessfulRequests: true`).

## 3. Authorization & Ownership
- **Projects:** `projectController.ts` checks `ownerId === userId` on get/update/delete.
- **Workflows:** `ownsWorkflow()` joins `Workflow` → `Project` and checks `ownerId === userId`.
- **Workers:** `workerRoutes.ts` joins `Worker` → `Project` and checks `ownerId === userId`.
- **Jobs & DLQ:** Queries filter by `submitted_by = req.user.userId`.

## 4. Security Gaps
1. **No RBAC / Roles:** `User` model has no `role` field; all authenticated users have identical permissions within their owned projects.
2. **No API Key Auth:** `APIKey` table exists in `prisma/schema.prisma`, but no middleware or routes implement API key issuance/validation/revocation.
3. **In-memory Rate Limiter:** `express-rate-limit` uses the default in-memory store rather than a shared Redis store across horizontally scaled API replicas.
