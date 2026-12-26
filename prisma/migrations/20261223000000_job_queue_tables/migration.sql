CREATE TABLE IF NOT EXISTS "jobs" (
  "id" TEXT PRIMARY KEY,
  "type" TEXT NOT NULL,
  "priority" TEXT NOT NULL,
  "payload" JSONB,
  "status" TEXT NOT NULL DEFAULT 'WAITING',
  "current_attempt" INTEGER NOT NULL DEFAULT 0,
  "max_attempts" INTEGER NOT NULL DEFAULT 5,
  "idempotency_key" TEXT,
  "error_message" TEXT,
  "result" JSONB,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "submitted_by" TEXT NOT NULL,
  "completed_at" TIMESTAMP(3),
  "lease_expires_at" TIMESTAMP(3)
);

CREATE INDEX IF NOT EXISTS "jobs_status_priority_created_idx"
  ON "jobs" ("status", "priority", "created_at");

CREATE UNIQUE INDEX IF NOT EXISTS "jobs_idempotency_key_idx"
  ON "jobs" ("idempotency_key")
  WHERE "idempotency_key" IS NOT NULL;
