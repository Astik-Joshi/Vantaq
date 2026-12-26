# Vantaq

**Distributed Job Queue & DAG Workflow Orchestration Platform**

Vantaq is a full-stack distributed background job processing and workflow orchestration system built with **Next.js 16**, **Express 5**, **PostgreSQL (Prisma)**, and **Redis**. It combines atomic job claiming, generation-fenced worker leases, priority queues, idempotent dead-letter replay, and DAG workflow execution behind a responsive operations dashboard.

---

## Architecture Overview

```mermaid
flowchart LR
    Client["Next.js 16 Frontend (:3001)"] -->|REST + Bearer JWT + Cookies| API["Express 5 API (:3000)"]
    API -->|Prisma + Parameterized SQL| PG[(PostgreSQL 15)]
    API -->|Sorted Sets + TokenStore| Redis[(Redis 7 AOF / noeviction)]
    Worker["Distributed Worker"] -->|Heartbeat + Poll| Redis
    Worker -->|Atomic Claim + Fencing| PG
    Prom["Prometheus"] -->|GET /metrics| API
```

### Core Capabilities

- **Priority Job Queues:** Separate Redis sorted sets (`CRITICAL`, `HIGH`, `NORMAL`, `LOW`) with FIFO ordering, `idempotencyKey` deduplication, cancellation, and manual retry.
- **Distributed Workers & Fencing:** Horizontally scalable worker processes (`apps/api/src/jobs/workerEntrypoint.ts`) with configurable concurrency, Redis + PostgreSQL heartbeats, `60s` leases, `45s` stale detection, and generation fencing (`job_attempts` unique `(job_id, generation)`).
- **Failure Recovery & Dead-Letter Replay:** Stalled-job recovery, Redis/PostgreSQL reconciliation, and transactional idempotent dead-letter replay (`dead_letter_jobs` + `dead_letter_replays`).
- **Workflow DAG Orchestration:** Multi-task workflows with cycle detection, sequential/parallel dependency scheduling, pause/resume/cancel, and execution history.
- **Authentication & Security:** `bcrypt` (12 rounds), short-lived JWT access tokens, rotating `jti`-unique `HttpOnly` refresh cookies with concurrent in-flight deduplication, fail-closed Redis `TokenStore` in production, `csurf` protection on `/api/v1/projects`, Helmet CSP, CORS allowlist, and rate limiting.
- **Operations Dashboard:** Responsive Next.js UI (`360px`–`1920px`) with Light/Dark mode, live worker fleet & queue distribution charts (Recharts), interactive Job Explorer, Worker Monitor, and Workflow DAG viewer.

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | Next.js 16 (App Router, Turbopack), React 19, TypeScript, Tailwind CSS v4, TanStack Query v5, Recharts, Zod, Playwright |
| **Backend & Worker** | Node.js 20, Express 5, TypeScript, Prisma 6, `node-redis` 6, `jsonwebtoken`, `bcrypt`, `csurf`, `helmet`, Swagger UI |
| **Data & Coordination** | PostgreSQL 15, Redis 7 (`appendonly yes`, `noeviction`) |
| **Testing & CI** | Vitest 1.6, Supertest, Playwright E2E, GitHub Actions, Docker & Docker Compose |

---

## Quick Start (Docker Compose)

### 1. Configure Environment

```bash
cp .env.example .env
```

Update `.env` with strong values for `POSTGRES_PASSWORD`, `JWT_SECRET` (32+ chars), and `JWT_REFRESH_SECRET` (32+ chars).

### 2. Start the Full Stack

```bash
docker compose up --build -d
docker compose ps
```

Services started:
- **Frontend:** http://localhost:3001
- **API:** http://localhost:3000
- **API Health / Readiness:** http://localhost:3000/health and http://localhost:3000/health/ready
- **Swagger API Docs:** http://localhost:3000/api-docs/
- **Prometheus Metrics:** http://localhost:3000/metrics
- **Worker:** `vantaq-worker` (registers with PostgreSQL & Redis; set `WORKER_HANDLER_MODULE` to execute custom job handlers)

---

## Local Development & Testing

```bash
# Install workspace dependencies
pnpm install

# Generate Prisma client & run TypeScript checks
pnpm exec prisma generate
pnpm run typecheck
pnpm --filter frontend exec tsc --noEmit

# Run API unit & DB-backed tests (requires Postgres + Redis, e.g. docker-compose.integration.yml)
cd apps/api && pnpm test

# Run integration suite
powershell -ExecutionPolicy Bypass -File scripts/test-integration.ps1

# Run Playwright E2E & responsive checks (360px - 1920px)
pnpm --filter frontend exec playwright test --reporter=list
```

---

## Project Structure

```text
Vantaq/
├── apps/
│   ├── api/                 # Express API, job/queue coordinator, worker, workflow engine & Vitest suites
│   └── frontend/            # Next.js 16 App Router UI, Tailwind v4 design system & Playwright E2E
├── prisma/                  # Prisma schema & PostgreSQL migrations
├── scripts/                 # Integration test & verification scripts
├── docs/                    # Architecture, API, security, feature & deployment audits
├── Dockerfile.api           # Multi-stage non-root API & worker image
├── Dockerfile.frontend      # Multi-stage non-root Next.js standalone image
└── docker-compose.yml       # Postgres, Redis, migrate, API, worker & frontend stack
```

---

## Documentation

- [Project Audit & Feature Matrix](docs/PROJECT_AUDIT.md)
- [Architecture Reference](docs/ARCHITECTURE_REFERENCE.md)
- [Feature Reference](docs/FEATURE_REFERENCE.md)
- [API Reference Audit](docs/API_REFERENCE_AUDIT.md)
- [Security Audit](docs/SECURITY_AUDIT.md)
- [Deployment Readiness](docs/DEPLOYMENT_READINESS.md)
