ALTER TABLE "jobs"
  ADD COLUMN IF NOT EXISTS "generation" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "current_worker_id" TEXT;

CREATE INDEX IF NOT EXISTS "jobs_active_lease_idx"
  ON "jobs" ("status", "lease_expires_at")
  WHERE "status" = 'ACTIVE';
