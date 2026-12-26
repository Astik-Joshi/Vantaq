DROP INDEX IF EXISTS "Worker_projectId_key";
ALTER TABLE "Project" DROP COLUMN IF EXISTS "workerId";

ALTER TABLE "Worker"
  ADD COLUMN "concurrency" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "activeJobs" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "processedJobs" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "succeededJobs" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "failedJobs" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN "processId" TEXT,
  ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE INDEX "Worker_projectId_idx" ON "Worker"("projectId");
CREATE INDEX "Worker_status_idx" ON "Worker"("status");
CREATE INDEX "Worker_lastHeartbeat_idx" ON "Worker"("lastHeartbeat");
