# Vantaq TODO

## Phase 1: Architecture and System Design ✅ COMPLETE

- [x] Create ARCHITECTURE.md - High-level system architecture diagram
- [x] Create docs/architecture/system-overview.md - System decomposition and core characteristics
- [x] Create docs/architecture/database-design.md - PostgreSQL schema with 12 entities
- [x] Create docs/architecture/redis-architecture.md - Redis data structures and naming
- [x] Create docs/architecture/job-lifecycle.md - Job state machine with 6 states, 8 transitions
- [x] Create docs/architecture/worker-architecture.md - Worker process design and lifecycle
- [x] Create docs/architecture/failure-recovery.md - Failure classification and recovery procedures
- [x] Create DEVELOPMENT_LOG.md - Documentation of architectural decisions and findings
- [x] Create TODO.md - Task tracking

## Phase 2: Infrastructure Setup

- [ ] Initialize git repository and configure remote
- [ ] Create Docker Compose with Redis (with AOF persistence) and PostgreSQL
- [ ] Set up Prisma schema from documented PostgreSQL design
- [ ] Run database migrations and verify schema

## Phase 3: Backend API Implementation

- [ ] Implement Job submission endpoint (POST /api/v1/jobs)
- [ ] Implement Job status retrieval (GET /api/v1/jobs/{id})
- [ ] Implement Queue management endpoints
- [ ] Implement Worker registration and heartbeat endpoints
- [ ] Implement API key management endpoints
- [ ] Implement Workflow management endpoints
- [ ] Add Zod validation for all request/response bodies

## Phase 4: Worker Process

- [ ] Implement Node.js worker process
- [ ] Atomic job claiming via Lua script (ZRANGEBYSCORE → ZREM → SET NX PX → PostgreSQL UPDATE)
- [ ] Heartbeat mechanism (HSET every 10s)
- [ ] Job execution with timeout handling
- [ ] Lease renewal (every 20s via Lua script)
- [ ] Graceful SIGTERM handling
- [ ] Dead-letter queue handling
- [ ] Configurable concurrency per worker

## Phase 5: Frontend Implementation

- [ ] Next.js App Router job submission UI
- [ ] Workflow visualization component
- [ ] Real-time dashboard with WebSocket updates
- [ ] User management interface
- [ ] Queue and job browsing

## Phase 6: Monitoring and Observability

- [ ] Prometheus metrics export (job throughput, queue depth, worker health)
- [ ] Grafana dashboard generation
- [ ] WebSocket real-time updates for dashboard
- [ ] Structured logging setup
- [ ] Alerting rules configuration

## Phase 7: Authentication and Security

- [ ] API key authentication middleware
- [ ] RBAC implementation
- [ ] Rate limiting per endpoint
- [ ] Audit logging integration
- [ ] Security headers (CSP, HSTS, X-Content-Type-Options, etc.)

## Phase 8: Testing
- [x] Unit tests for all utilities and components
- [x] Isolated PostgreSQL/Redis integration tests for queue, workflow, API ownership, and recovery
- [ ] E2E tests for critical user flows (Playwright)
- [x] Separate-process worker contention, crash recovery, graceful shutdown, and database interruption tests
- [x] Reproducible queue throughput, latency, retry, concurrency, and lease-recovery benchmarks
- [ ] Reach 80% meaningful backend coverage (measured coverage currently remains below the configured threshold)

## Phase 9: CI/CD Pipeline
- [x] Docker build configuration
- [x] CI pipeline (test execution, build)
- [ ] CD pipeline (deployment to staging/production)
- [ ] Automated security scanning (planned in deployment workflow)

## Phase 1 Completion Notes

**CRITICAL FIX Applied**: Lua script in `docs/architecture/worker-architecture.md` was corrected to use `SET` (lock acquisition) BEFORE `ZREM` (queue removal). Previous ordering violated the at-least-once delivery guarantee - if lock failed, jobs would be permanently lost.

**Files Updated Post-Phase 1 Completion**:
- `docs/architecture/worker-architecture.md` - Fixed Lua script ordering
- `docs/architecture/job-lifecycle.md` - Updated example flow and transition table
- `DEVELOPMENT_LOG.md` - Documented the fix
- `ARCHITECTURE.md` - To be updated with fix note

## Immediate Next Steps

1. Initialize git repository
2. Create .gitignore
3. Set up Docker Compose infrastructure
4. Implement Prisma schema and run migrations
5. Begin backend API development
