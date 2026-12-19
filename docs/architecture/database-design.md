# Database Design - PostgreSQL

## Entity Relationship Design

This section defines the PostgreSQL relational database schema for Vantaq. The design prioritizes data integrity, query performance, and clear separation between transient (Redis) and persistent (PostgreSQL) state.

### Entity: Users

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| id | UUID | PK, DEFAULT gen_random_uuid() | Unique user identifier |
| email | VARCHAR(255) | NOT NULL, UNIQUE | User email address |
| password_hash | VARCHAR(255) | NOT NULL | Bcrypted password hash |
| name | VARCHAR(100) | | Display name |
| role | VARCHAR(50) | DEFAULT 'worker' | User role (admin, user, worker) |
| created_at | TIMESTAMPTZ | NOT NULL, DEFAULT now() | Account creation timestamp |
| updated_at | TIMESTAMPTZ | NOT NULL, DEFAULT now() | Last update timestamp |

### Entity: Projects

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| id | UUID | PK, DEFAULT gen_random_uuid() | Unique project identifier |
| name | VARCHAR(200) | NOT NULL | Project name |
| description | TEXT | | Project description |
| owner_id | UUID | FK → users.id | Project owner |
| is_private | BOOLEAN | DEFAULT true | Visibility flag |
| created_at | TIMESTAMPTZ | NOT NULL, DEFAULT now() | Creation timestamp |
| updated_at | TIMESTAMPTZ | NOT NULL, DEFAULT now() | Last update timestamp |

### Entity: API Keys

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| id | UUID | PK, DEFAULT gen_random_uuid() | Unique API key identifier |
| key_hash | VARCHAR(255) | NOT NULL, UNIQUE | Hashed API key (never store raw key) |
| project_id | UUID | FK → projects.id | Associated project |
| name | VARCHAR(100) | NOT NULL | Key display name |
| permissions | JSONB | | Scoped permissions array |
| is_active | BOOLEAN | DEFAULT true | Key activation status |
| created_at | TIMESTAMPTZ | NOT NULL, DEFAULT now() | Creation timestamp |
| last_used_at | TIMESTAMPTZ | | Last timestamp this key was used |

### Entity: Queues

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| id | UUID | PK, DEFAULT gen_random_uuid() | Unique queue identifier |
| name | VARCHAR(100) | NOT NULL | Queue name |
| project_id | UUID | FK → projects.id | Associated project |
| description | TEXT | | Queue description |
| max_concurrency | INTEGER | DEFAULT 10 | Max concurrent workers |
| priority | INTEGER | DEFAULT 0 | Default job priority |
| is_paused | BOOLEAN | DEFAULT false | Queue pause status |
| created_at | TIMESTAMPTZ | NOT NULL, DEFAULT now() | Creation timestamp |
| updated_at | TIMESTAMPTZ | NOT NULL, DEFAULT now() | Last update timestamp |

### Entity: Jobs

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| id | UUID | PK, DEFAULT gen_random_uuid() | Unique job identifier |
| queue_id | UUID | FK → queues.id | Parent queue |
| project_id | UUID | FK → projects.id | Associated project |
| user_id | UUID | FK → users.id | Job submitter |
| title | VARCHAR(200) | NOT NULL | Job description/title |
| status | VARCHAR(20) | DEFAULT 'WAITING' | Current job status |
| payload | JSONB | NOT NULL | Job data payload |
| priority | INTEGER | DEFAULT 0 | Job-specific priority |
| attempts | INTEGER | DEFAULT 0 | Number of execution attempts |
| max_attempts | INTEGER | DEFAULT 3 | Maximum retry attempts |
| delay_until | TIMESTAMPTZ | | Scheduled execution time |
| scheduled_at | TIMESTAMPTZ | | When job was scheduled |
| started_at | TIMESTAMPTZ | | When job execution started |
| completed_at | TIMESTAMPTZ | | When job execution completed |
| result | JSONB | | Job execution result |
| error | TEXT | | Last error message |
| error_type | VARCHAR(100) | | Error type classification |
| workflow_id | UUID | FK → workflows.id | Associated workflow (nullable) |
| created_at | TIMESTAMPTZ | NOT NULL, DEFAULT now() | Creation timestamp |
| updated_at | TIMESTAMPTZ | NOT NULL, DEFAULT now() | Last update timestamp |

### Entity: Job Attempts

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| id | UUID | PK, DEFAULT gen_random_uuid() | Unique attempt identifier |
| job_id | UUID | FK → jobs.id | Parent job |
| worker_id | UUID | FK → workers.id | Worker that executed |
| status | VARCHAR(20) | NOT NULL | Attempt status (succeeded/failed) |
| started_at | TIMESTAMPTZ | NOT NULL | Attempt start time |
| completed_at | TIMESTAMPTZ | | Attempt completion time |
| duration_ms | INTEGER | | Execution duration in ms |
| output | JSONB | | Execution output/result |
| error | TEXT | | Error details if failed |
| created_at | TIMESTAMPTZ | NOT NULL, DEFAULT now() | Creation timestamp |

### Entity: Workers

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| id | UUID | PK, DEFAULT gen_random_uuid() | Unique worker identifier |
| name | VARCHAR(200) | NOT NULL | Worker display name |
| project_id | UUID | FK → projects.id | Associated project |
| redis_worker_id | VARCHAR(255) | | Redis-registered worker ID |
| status | VARCHAR(20) | DEFAULT 'idle' | Current worker status |
| concurrency | INTEGER | DEFAULT 1 | Max concurrent jobs |
| last_heartbeat_at | TIMESTAMPTZ | | Last heartbeat timestamp |
| connected_at | TIMESTAMPTZ | | Connection start timestamp |
| disconnected_at | TIMESTAMPTZ | | Disconnection timestamp |
| is_active | BOOLEAN | DEFAULT true | Whether worker is active |
| created_at | TIMESTAMPTZ | NOT NULL, DEFAULT now() | Creation timestamp |

### Entity: Worker Heartbeats

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| id | UUID | PK, DEFAULT gen_random_uuid() | Unique heartbeat record |
| worker_id | UUID | FK → workers.id | Associated worker |
| heartbeat_at | TIMESTAMPTZ | NOT NULL | Timestamp of heartbeat |
| redis_key | VARCHAR(255) | | Redis key for this heartbeat |
| status | VARCHAR(20) | DEFAULT 'ok' | Heartbeat status |

### Entity: Workflows

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| id | UUID | PK, DEFAULT gen_random_uuid() | Unique workflow identifier |
| name | VARCHAR(200) | NOT NULL | Workflow name |
| description | TEXT | | Workflow description |
| project_id | UUID | FK → projects.id | Associated project |
| owner_id | UUID | FK → users.id | Workflow creator |
| definition | JSONB | NOT NULL | Workflow definition (graph) |
| status | VARCHAR(20) | DEFAULT 'draft' | Current workflow status |
| is_paused | BOOLEAN | DEFAULT false | Whether workflow is paused |
| created_at | TIMESTAMPTZ | NOT NULL, DEFAULT now() | Creation timestamp |
| updated_at | TIMESTAMPTZ | NOT NULL, DEFAULT now() | Last update timestamp |

### Entity: Workflow Tasks

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| id | UUID | PK, DEFAULT gen_random_uuid() | Unique task identifier |
| workflow_id | UUID | FK → workflows.id | Parent workflow |
| task_name | VARCHAR(100) | NOT NULL | Task name/identifier |
| task_type | VARCHAR(50) | NOT NULL | Type (sequential, parallel, conditional) |
| depends_on | JSONB | | Array of task IDs this depends on |
| condition | JSONB | | Conditional execution criteria |
| order_index | INTEGER | | Execution order within workflow |
| status | VARCHAR(20) | DEFAULT 'pending' | Current task status |
| started_at | TIMESTAMPTZ | | When task execution started |
| completed_at | TIMESTAMPTZ | | When task execution completed |
| result | JSONB | | Task execution result |
| error | TEXT | | Error details if failed |
| created_at | TIMESTAMPTZ | NOT NULL, DEFAULT now() | Creation timestamp |
| updated_at | TIMESTAMPTZ | NOT NULL, DEFAULT now() | Last update timestamp |

### Entity: Execution Logs

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| id | UUID | PK, DEFAULT gen_random_uuid() | Unique log identifier |
| job_id | UUID | FK → jobs.id | Associated job |
| worker_id | UUID | FK → workers.id | Worker that generated log |
| level | VARCHAR(20) | NOT NULL | Log level (info, warn, error) |
| message | TEXT | NOT NULL | Log message |
| payload | JSONB | | Additional context data |
| created_at | TIMESTAMPTZ | NOT NULL, DEFAULT now() | Log creation timestamp |

### Entity: Audit Events

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| id | UUID | PK, DEFAULT gen_random_uuid() | Unique audit identifier |
| project_id | UUID | FK → projects.id | Associated project (nullable) |
| user_id | UUID | FK → users.id | User who triggered event (nullable) |
| event_type | VARCHAR(100) | NOT NULL | Type of audit event |
| resource_type | VARCHAR(100) | | Resource affected (job, workflow, etc.) |
| resource_id | UUID | | Resource identifier |
| action | VARCHAR(100) | NOT NULL | Action performed |
| details | JSONB | | Additional context |
| ip_address | VARCHAR(45) | | Client IP address |
| user_agent | TEXT | | Client user agent |
| created_at | TIMESTAMPTZ | NOT NULL, DEFAULT now() | Event timestamp |

---

## Indexes & Performance

### Critical Indexes

```sql
-- Jobs table: Primary query patterns
CREATE INDEX idx_jobs_queue_status ON queues_id, status;
CREATE INDEX idx_jobs_priority_delay ON priority, delay_until;
CREATE INDEX idx_jobs_user ON user_id;
CREATE INDEX idx_jobs_workflow ON workflow_id;

-- Workers table: Heartbeat monitoring
CREATE INDEX idx_workers_project_status ON project_id, status;
CREATE INDEX idx_workers_heartbeat ON last_heartbeat_at;

-- Queues table: Project scoping
CREATE INDEX idx_queues_project ON project_id;

-- API Keys: Validation
CREATE INDEX idx_api_keys_hash ON key_hash;
CREATE INDEX idx_api_keys_project ON project_id;

-- Workflows: Project scoping
CREATE INDEX idx_workflows_project ON project_id;
```

### Query Patterns & Justification

| Pattern | Justification |
|---------|--------------|
| `SELECT * FROM jobs WHERE queue_id = X AND status = 'WAITING'` | Core: dequeue operations need to find waiting jobs quickly |
| `SELECT * FROM jobs WHERE priority > 0 ORDER BY priority DESC` | Priority dispatch: higher priority jobs first |
| `SELECT * FROM workers WHERE project_id = X AND status != 'idle'` | Monitoring: track active workers per project |
| `SELECT * FROM jobs WHERE delay_until <= NOW()` | Delayed job scheduling: retrieve jobs ready to execute |
| `SELECT * FROM workflow_tasks WHERE workflow_id = X AND status = 'pending'` | Workflow execution: find pending tasks |

### Data Retention Policy

| Data Type | Retention Period | Reason |
|-----------|-----------------|--------|
| Jobs (completed) | 90 days | For audit and debugging |
| Job attempts | 180 days | Retry pattern analysis |
| Worker heartbeats | 30 days | Liveness detection history |
| Execution logs | 365 days | Full audit trail |
| Audit events | 365 days | Compliance and security |
| Workflows (draft) | 30 days | Unused workflow cleanup |
| Projects | Indefinite | Business persistence |

### Cleanup Strategy

- **Scheduled prisma migrate** job to archive completed jobs older than 90 days
- **Background worker** to purge worker heartbeats older than 30 days
- **Daily cron** to clean execution logs older than 365 days
- **Soft delete** pattern: set `is_active = false` rather than physical deletion

### Relationships Summary

- **Users ↔ Projects**: One-to-many (user owns many projects)
- **Projects ↔ Queues**: One-to-many (project contains many queues)
- **Projects ↔ API Keys**: One-to-many (project has many API keys)
- **Projects ↔ Jobs**: One-to-many (project contains many jobs)
- **Projects ↔ Workflows**: One-to-many (project contains many workflows)
- **Queues ↔ Jobs**: One-to-many (queue contains many jobs)
- **Users ↔ Jobs**: One-to-many (user submits many jobs)
- **Workers ↔ Job Attempts**: One-to-many (worker executes many attempts)
- **Workflows ↔ Workflow Tasks**: One-to-many (workflow has many tasks)
- **Jobs ↔ Execution Logs**: One-to-many (job generates many logs)
- **Projects ↔ Audit Events**: Many-to-many (project involved in many events, user involved in many events)

### Why This Schema (Not Redundant)

1. **Job payload stored in PostgreSQL** because job results may need long-term retention and complex querying that Redis doesn't support efficiently
2. **Worker state in Redis** for real-time coordination, while worker metadata persists in PostgreSQL
3. **Separate job_attempts table** enables retry history analysis without bloating the main jobs table
4. **Execution logs separate from job results** - logs are append-only for audit, results are the final output
5. **API key hash (not key)** follows security best practices - never store raw secrets in DB
6. **Workflow definition as JSONB** allows flexible graph structures without schema migrations