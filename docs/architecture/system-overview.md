# System Overview

## Project Vantaq

Vantaq is a distributed background job processing and workflow orchestration platform designed for reliability, horizontal scalability, and operational observability. It addresses the need for robust background job processing in modern web applications, supporting use cases such as bulk email processing, PDF generation, image processing, data synchronization, scheduled maintenance, and AI background processing.

### Core Characteristics

| Attribute | Description |
|-----------|-------------|
| **Throughput** | Designed for moderate-to-high job volumes (100s-10,000s jobs/day) |
| **Scalability** | Horizontally scalable worker processes and API instances |
| **Reliability** | At-least-once delivery with graceful failure recovery |
| **Fault Tolerance** | Worker crash detection, lease recovery, dead-letter queues |
| **Observability** | Real-time monitoring via WebSockets, Prometheus metrics, Grafana dashboards |
| **Security** | API key authentication, RBAC, rate limiting, audit logging |

### System Decomposition

Vantaq consists of the following major subsystems:

1. **Frontend Application** (Next.js App Router)
   - Job submission UI
   - Workflow visualization
   - Real-time dashboard
   - User management

2. **Backend API** (Express.js)
   - RESTful API endpoints under `/api/v1`
   - Authentication and authorization
   - Job queue management
   - WebSocket event routing

3. **Job Queue Infrastructure**
   - Redis for transient job state and coordination
   - PostgreSQL for persistent job records

4. **Worker Processes**
   - Independent processes that claim and execute jobs
   - Heartbeat-based liveness detection
   - Configurable concurrency per worker

5. **Workflow Orchestration Engine**
   - Dependency graph management
   - Sequential and parallel task execution
   - Conditional branching
   - Workflow cancellation and recovery

6. **Monitoring & Observability**
   - Prometheus metrics export
   - Grafana dashboard generation
   - WebSocket real-time updates
   - Structured logging

7. **Authentication & Security**
   - API key management
   - JWT sessions
   - Role-based access control (RBAC)
   - Project isolation

### Key Design Principles

- **Immutability**: State transitions create new state rather than mutating existing state
- **Explicit boundaries**: Clear separation between Redis (transient) and PostgreSQL (persistent)
- **Failure-first design**: All subsystems designed to handle failures gracefully
- **Observable by default**: Metrics, logs, and traces emitted at every layer
- **Modular architecture**: Components can be scaled independently