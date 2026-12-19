# Vantaq - Distributed Job Processing & Workflow Orchestration Platform

## Project Overview

**Vantaq** is a distributed background job processing and workflow orchestration platform that allows applications to:

- Submit asynchronous jobs
- Distribute jobs across multiple worker processes
- Manage multiple queues
- Execute prioritised jobs
- Schedule future jobs
- Retry failed jobs
- Recover from worker failures
- Monitor execution in real time
- Build workflows containing dependent tasks
- Analyse system performance and reliability

### Technology Stack

| Layer | Technology |
|-------|-----------|
| Frontend | Next.js App Router, TypeScript, Tailwind CSS, shadcn/ui, Recharts, TanStack Query |
| Backend | Node.js, TypeScript, Express.js, REST APIs, WebSockets, Zod |
| Infrastructure | Redis, PostgreSQL, Prisma, Docker, Docker Compose, Prometheus, Grafana |
| Testing | Vitest/Jest, Supertest, Integration tests, Concurrency tests, Load testing |

---

## Architecture Diagrams

### High-Level System Architecture

```mermaid
flowchart LR
    subgraph Frontend
        A[Next.js App Router]
        B[React Components]
        C[API Routes]
    end

    subgraph Backend
        D[Express.js API Server]
        E[Job Submission Service]
        F[Workflow Engine]
        G[Queue Manager]
    end

    subgraph Infrastructure
        H[Redis - Job Queues & Coordination]
        I[PostgreSQL - Persistent State]
        J[WebSocket Gateway]
        K[Prometheus - Metrics]
        L[Grafana - Dashboards]
        M[Docker Compose - Orchestration]
    end

    subgraph Monitoring
        N[Alerting]
        O[Log Aggregation]
    end

    A -->|HTTP/WS| D
    B -->|HTTP/WS| D
    D -->|Redis| H
    D -->|Postgres| I
    D -->|WebSocket| J
    D -->|Metrics| K
    K -->|Grafana| L
    D -->|Logs| O

    style Frontend fill:#e3f2fd,stroke:#1976d2,stroke-width:2px
    style Backend fill:#e8f5e9,stroke:#388e3c,stroke-width:2px
    style Infrastructure fill:#fff3e0,stroke:#f57c00,stroke-width:2px
    style Monitoring fill:#f3e5f5,stroke:#8e24aa,stroke-width:2px

    Note: Phase 1 architecture documents include a critical fix to the Lua script for atomic job claiming. The script uses `SET` (lock acquisition) BEFORE `ZREM` (queue removal) to ensure at-least-once delivery guarantee - this ordering prevents job loss if lock acquisition fails.