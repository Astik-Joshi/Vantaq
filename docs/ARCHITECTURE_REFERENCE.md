# Vantaq — Architecture Reference (Verified Implementation)

## 1. System Architecture

Vantaq is a **4-tier distributed job queue and DAG workflow orchestration platform**:
1. **Frontend (`apps/frontend`):** Next.js 16 (App Router, Turbopack, standalone output), React 19, TypeScript, Tailwind CSS v4, TanStack Query v5, Recharts.
2. **Backend API (`apps/api/src/server.ts`):** Express 5, TypeScript, Zod, Prisma Client, `node-redis` v6.
3. **Distributed Worker (`apps/api/src/jobs/workerEntrypoint.ts`):** Standalone Node.js process polling Redis priority queues, claiming jobs atomically in PostgreSQL, running handlers concurrently, and advancing DAG workflows.
4. **State & Coordination:**
   - **PostgreSQL 15:** Durable source of truth (users, projects, jobs, attempts, dead-letter jobs, workers, workflows, executions).
   - **Redis 7 (`appendonly yes`, `noeviction`):** Ephemeral coordination (priority sorted sets, job detail hashes, worker heartbeats, and production refresh-token store).

```mermaid
flowchart LR
    User["Browser / API Client"] -->|HTTPS REST| API["Express API (:3000)"]
    User -->|HTTP (:3001)| FE["Next.js Frontend"]
    FE -->|REST + Bearer + Cookies| API
    API -->|Prisma + Raw SQL| PG[(PostgreSQL 15)]
    API -->|Sorted Sets + TokenStore| Redis[(Redis 7 AOF)]
    Worker["Worker Process"] -->|Heartbeat + Poll| Redis
    Worker -->|Atomic Claim + Fencing| PG
    Prom["Prometheus Scraper"] -->|GET /metrics| API
```

---

## 2. Core Execution Lifecycles

### 2.1 Job Submission & Execution Lifecycle
```mermaid
sequenceDiagram
    autonumber
    actor Client
    participant API as Express API
    participant PG as PostgreSQL (jobs)
    participant Redis as Redis (Sorted Sets)
    participant Worker as Worker Process

    Client->>API: POST /api/v1/jobs/submit { type, priority, payload, idempotencyKey? }
    API->>PG: Check idempotencyKey (per submitted_by)
    API->>PG: INSERT INTO jobs (status='WAITING', generation=0)
    API->>Redis: ZADD job_queue:waiting:<priority> (-createdAt, jobId)
    API-->>Client: 201 Created { job }

    loop Poll Interval (1000ms)
        Worker->>Redis: ZRANGE job_queue:waiting:<priority> (CRITICAL -> LOW)
        Worker->>PG: UPDATE jobs SET status='ACTIVE', generation=generation+1, lease_expires_at=... WHERE id=$1 AND status='WAITING' RETURNING generation
        Worker->>PG: INSERT INTO job_attempts (attempt_number, worker_id, generation, 'ACTIVE')
        Worker->>Redis: ZREM waiting set & HSET job_queue:details:<id>
        Worker->>Worker: Execute registered handler(job)
        alt Success
            Worker->>PG: UPDATE jobs SET status='COMPLETED', result=... WHERE id=$1 AND generation=$2
        else Failure (< max_attempts)
            Worker->>PG: Requeue WAITING with backoff
        else Exhausted (>= max_attempts)
            Worker->>PG: Move to dead_letter_jobs & mark FAILED
        end
    end
```

### 2.2 Authentication & Concurrent Refresh Lifecycle
```mermaid
sequenceDiagram
    autonumber
    participant Browser as Next.js Client (libs/api.ts)
    participant API as Express API (/api/v1/auth)
    participant Redis as Redis TokenStore

    Browser->>API: POST /api/v1/auth/login
    API->>Redis: SETEX refresh:<jwt+jti> 30d { userId, version: 1 }
    API-->>Browser: 200 { accessToken } + HttpOnly Set-Cookie: refreshToken

    Note over Browser: On page load, restoreSession() checks JWT exp claim
    Browser->>API: POST /api/v1/auth/refresh-token (deduped via refreshPromise)
    API->>API: Dedup concurrent calls via refreshInFlight Map
    API->>Redis: Rotate token (new jti, version+1) & mark old replacedBy
    API-->>Browser: 200 { accessToken, refreshToken } + updated HttpOnly cookie
```

### 2.3 Real-Time Update Mechanism
- **Actual Implementation:** Polling-based (not WebSockets). `useWorkerStats()` and `useWorkerListing()` in `apps/frontend/hooks/useWorkers.ts` poll every `10_000ms` (`refetchInterval: 10_000`). Queue/job/workflow views refresh on mutations via TanStack Query `invalidateQueries` and manual Refresh actions.
