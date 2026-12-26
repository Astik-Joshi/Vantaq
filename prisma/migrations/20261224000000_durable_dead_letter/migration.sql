CREATE TABLE IF NOT EXISTS job_attempts (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  attempt_number INTEGER NOT NULL,
  worker_id TEXT NOT NULL,
  generation INTEGER NOT NULL,
  status TEXT NOT NULL,
  started_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at TIMESTAMP(3),
  error_message TEXT,
  result JSONB,
  CONSTRAINT job_attempts_job_attempt_key UNIQUE (job_id, attempt_number),
  CONSTRAINT job_attempts_job_generation_key UNIQUE (job_id, generation)
);

CREATE INDEX IF NOT EXISTS job_attempts_job_started_idx
  ON job_attempts (job_id, started_at);

CREATE TABLE IF NOT EXISTS dead_letter_jobs (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL UNIQUE REFERENCES jobs(id) ON DELETE CASCADE,
  original_payload JSONB,
  failure_reason TEXT NOT NULL,
  attempt_count INTEGER NOT NULL,
  failed_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  replay_count INTEGER NOT NULL DEFAULT 0,
  last_replayed_at TIMESTAMP(3),
  last_replayed_by TEXT
);

CREATE INDEX IF NOT EXISTS dead_letter_jobs_failed_at_idx
  ON dead_letter_jobs (failed_at);

CREATE TABLE IF NOT EXISTS dead_letter_replays (
  id TEXT PRIMARY KEY,
  dead_letter_id TEXT NOT NULL REFERENCES dead_letter_jobs(id) ON DELETE CASCADE,
  job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  request_key TEXT NOT NULL UNIQUE,
  requested_by TEXT NOT NULL,
  requested_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS dead_letter_replays_dead_letter_requested_idx
  ON dead_letter_replays (dead_letter_id, requested_at);

DROP INDEX IF EXISTS jobs_idempotency_key_idx;
CREATE UNIQUE INDEX IF NOT EXISTS jobs_submitter_idempotency_key_idx
  ON jobs (submitted_by, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
