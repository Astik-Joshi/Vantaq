CREATE TABLE IF NOT EXISTS "workflow_executions" (
  "id" TEXT PRIMARY KEY,
  "workflow_id" TEXT NOT NULL REFERENCES "Workflow"("id") ON DELETE CASCADE,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "definition" JSONB NOT NULL,
  "started_at" TIMESTAMP(3),
  "completed_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS "workflow_executions_workflow_created_idx"
  ON "workflow_executions" ("workflow_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "workflow_executions_status_idx"
  ON "workflow_executions" ("status");

CREATE TABLE IF NOT EXISTS "workflow_execution_tasks" (
  "execution_id" TEXT NOT NULL REFERENCES "workflow_executions"("id") ON DELETE CASCADE,
  "task_id" TEXT NOT NULL,
  "job_id" TEXT UNIQUE,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "output" JSONB,
  "error" TEXT,
  "started_at" TIMESTAMP(3),
  "completed_at" TIMESTAMP(3),
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("execution_id", "task_id")
);

CREATE INDEX IF NOT EXISTS "workflow_execution_tasks_job_idx"
  ON "workflow_execution_tasks" ("job_id");
