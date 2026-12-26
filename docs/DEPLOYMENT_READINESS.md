# Vantaq — Deployment Readiness & Operations Guide

## 1. Infrastructure & Containerization
- **`Dockerfile.api`:** Multi-stage `node:20-alpine` build (`pnpm install`, `prisma generate`, `tsc -p tsconfig.json`), runs as non-root `vantaq` user on port `3000`.
- **`Dockerfile.frontend`:** Multi-stage `node:20-alpine` build with `NEXT_PUBLIC_API_URL` build arg, Next.js `output: "standalone"`, runs as non-root `vantaq` user on port `3001`.
- **`docker-compose.yml`:**
  - `postgres` (`postgres:15-alpine`, healthchecked via `pg_isready`, persistent volume `postgres_data`).
  - `redis` (`redis:7-alpine`, `--appendonly yes --appendfsync everysec --maxmemory 512mb --maxmemory-policy noeviction`, persistent volume `redis_data`).
  - `migrate` (runs `prisma migrate deploy` before `api` and `worker` start).
  - `api` (healthchecked via `GET /health`, graceful `SIGTERM`/`SIGINT` closing Prisma, Redis, and HTTP server).
  - `worker` (runs `dist/apps/api/src/jobs/workerEntrypoint.js`, `WORKER_CONCURRENCY=4`).
  - `frontend` (port `3001 -> 3000`, depends on `api` healthy).

## 2. Environment Variables (`env.ts` & `.env.example`)
Required in production (`validateProductionSecrets()` throws on startup if invalid):
- `POSTGRES_PASSWORD`, `DATABASE_URL`
- `REDIS_URL` (mandatory in production; throws if missing)
- `JWT_SECRET` (`>= 32` chars, rejects `replace-with`, `change-me`, `development`, `secret`)
- `JWT_REFRESH_SECRET` (`>= 32` chars, rejects placeholders)
- `CORS_ORIGIN` (single or comma-separated valid URLs; HTTPS origins auto-enable `Secure` cookies via `csrfCookieSecure`)
- `NEXT_PUBLIC_API_URL` (baked into Next.js frontend bundle at build time)

## 3. CI/CD (`.github/workflows/ci.yml`)
Runs on `push` and `pull_request` with Postgres 15 & Redis 7 service containers:
- `prisma generate` → `prisma validate` → `prisma migrate deploy`
- `pnpm typecheck` → `pnpm test` → `pnpm build`
- Frontend `tsc --noEmit` → `next build`
- `docker build` for both `Dockerfile.api` and `Dockerfile.frontend`

## 4. Production Readiness Checklist & Remaining Manual Steps
- [x] Multi-stage non-root Dockerfiles for API, Worker, and Frontend.
- [x] Prisma migrations idempotent via `migrate deploy` (6 migrations).
- [x] Redis `noeviction` + AOF persistence enabled.
- [x] `/health`, `/health/ready` (DB + Redis), and `/metrics` (Prometheus) verified.
- [ ] Configure TLS/HTTPS reverse proxy (Nginx/ALB/Cloudflare) in front of `api` and `frontend` so `Secure` cookies are transmitted over HTTPS.
- [ ] Supply `WORKER_HANDLER_MODULE` if executing custom job types beyond queue coordination.
- [ ] Configure Prometheus scrape target on `/metrics` and external Postgres/Redis backup schedules (none provisioned in repo).
- [ ] Provision Grafana dashboards if visual APM/queue charts are required externally.
