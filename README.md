# Vantaq - Distributed Job Processing & Workflow Orchestration Platform

**Vantaq** is a distributed background job processing and workflow orchestration platform designed for reliability, horizontal scalability, and operational observability.

## Quick Links

- [Architecture Overview](docs/architecture/system-overview.md)
- [System Architecture](ARCHITECTURE.md)
- [Database Design](docs/architecture/database-design.md)
- [Redis Architecture](docs/architecture/redis-architecture.md)
- [Job Lifecycle](docs/architecture/job-lifecycle.md)
- [Worker Architecture](docs/architecture/worker-architecture.md)
- [Failure Recovery](docs/architecture/failure-recovery.md)

## Project Overview

Vantaq allows applications to:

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
|-------|------------|
| **Frontend** | Next.js App Router, TypeScript, Tailwind CSS, shadcn/ui, Recharts, TanStack Query |
| **Backend** | Node.js, TypeScript, Express.js, REST APIs, WebSockets, Zod |
| **Infrastructure** | Redis, PostgreSQL, Prisma, Docker, Docker Compose, Prometheus, Grafana |
| **Testing** | Vitest/Jest, Supertest, Integration tests, Concurrency tests, Load testing |

## Getting Started

### Prerequisites

- Node.js 20+
- Docker and Docker Compose
- PostgreSQL 15+ (or Docker)
- Redis 7+ (or Docker)

### Installation

```bash
# Clone the repository
git clone <repository-url>
cd vantaq

# Install dependencies
npm install

# Start infrastructure (Redis + PostgreSQL)
docker-compose up -d

# Run database migrations
npx prisma migrate deploy

# Start the development server
npm run dev
```

### Development

- **Backend API**: http://localhost:3000/api/v1
- **WebSocket Gateway**: ws://localhost:3000
- **Prometheus Metrics**: http://localhost:9090
- **Grafana Dashboards**: http://localhost:3001

## Phase Documentation

All Phase 1 architecture documentation is complete:

1. ✅ **ARCHITECTURE.md** - High-level system architecture diagram
2. ✅ **docs/architecture/system-overview.md** - System decomposition and core characteristics
3. ✅ **docs/architecture/database-design.md** - PostgreSQL schema with 12 entities
4. ✅ **docs/architecture/redis-architecture.md** - Redis data structures and naming conventions
5. ✅ **docs/architecture/job-lifecycle.md** - Job state machine with 6 states, 8 transitions
6. ✅ **docs/architecture/worker-architecture.md** - Worker process design and lifecycle
7. ✅ **docs/architecture/failure-recovery.md** - Failure classification and recovery procedures

## Development Log

- [DEVELOPMENT_LOG.md](DEVELOPMENT_LOG.md) - Architectural decisions and validation results
- [TODO.md](TODO.md) - Task tracking and Phase 2+ implementation sequence

## Security

**Never hardcode secrets in source code - ALWAYS use environment variables or a secret manager.**

- API keys are hashed (never store raw key) in PostgreSQL via `key_hash` column
- Rotate any secrets that may have been exposed
- Validate required secrets at startup
- Environment variables should be configured via `.env` file (never committed)

## License

MIT