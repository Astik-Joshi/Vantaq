import { randomUUID } from 'node:crypto'
import {
  JobPriority,
  JobStatus,
  JobRecord,
} from './jobTypes'
import { prisma as prismaBase } from '../lib/prisma'
import { redisClient } from '../lib/redis'

// Define QueueStats interface
export interface QueueStats {
  waiting: number
  active: number
  completed: number
  failed: number
  cancelled: number
}

// Read Redis dynamically so test clients and runtime restarts are observed.
function getRedisClient(): any {
  const g = globalThis as Record<string, unknown>
  return g.redis || redisClient
}

function getPrismaClient(): any {
  const g = globalThis as Record<string, unknown>
  const candidate = g.prisma as any
  if (candidate && (typeof candidate.$executeRaw === 'function' || typeof candidate.$queryRaw === 'function')) {
    return candidate
  }
  return prismaBase
}

// Priority sorted set keys — separate sets per priority for strict FIFO ordering
const PRIORITY_SORTED_SETS = {
  [JobPriority.CRITICAL]: 'job_queue:waiting:critical',
  [JobPriority.HIGH]: 'job_queue:waiting:high',
  [JobPriority.NORMAL]: 'job_queue:waiting:normal',
  [JobPriority.LOW]: 'job_queue:waiting:low',
}

// All-priorities sorted set (fallback / combined view)
const ALL_PRIORITIES_SORTED_SET = 'job_queue:waiting:all'

/**
 * Atomically claim the next highest-priority waiting job
 * Returns the job ID if claimed, or null if no waiting jobs
 */
export async function claimNextJob(priorityFilter?: JobPriority, workerIdOverride?: string): Promise<{ jobId: string | null, generation?: number, stats: QueueStats }> {
  const redis = getRedisClient()
  const prisma = getPrismaClient()
  if (!redis) {
    return { jobId: null, stats: { waiting: 0, active: 0, completed: 0, failed: 0, cancelled: 0 } }
  }

  try {
    const priorities = priorityFilter
      ? [priorityFilter]
      : [JobPriority.CRITICAL, JobPriority.HIGH, JobPriority.NORMAL, JobPriority.LOW]
    const workerId = workerIdOverride || `${process.pid}-${randomWorkerSuffix()}`
    for (const priority of priorities) {
      const sortedSet = PRIORITY_SORTED_SETS[priority]
      const ids: string[] = await redis.zRange(sortedSet, 0, 9, { REV: true })
      for (const jobId of ids) {
        const detailKey = `job_queue:details:${jobId}`
        const detailData = await redis.hGetAll(detailKey)
        const leaseExpiresAt = Date.now() + 60000
        const claimed = await prisma.$queryRaw<{ generation: number }[]>`
          WITH claimed AS (
            UPDATE jobs
            SET status = 'ACTIVE', current_attempt = current_attempt + 1,
                current_worker_id = ${workerId}, generation = generation + 1,
                lease_expires_at = to_timestamp(${leaseExpiresAt} / 1000.0)
            WHERE id = ${jobId} AND status = 'WAITING'
            RETURNING id, current_attempt, generation
          )
          INSERT INTO job_attempts (
            id, job_id, attempt_number, worker_id, generation, status, started_at
          )
          SELECT ${randomUUID()}, id, current_attempt, ${workerId}, generation, 'ACTIVE', NOW()
          FROM claimed
          RETURNING generation
        `
        if (!claimed.length) {
          await redis.zRem(sortedSet, jobId)
          await redis.zRem(ALL_PRIORITIES_SORTED_SET, jobId)
          continue
        }
        const generation = claimed[0].generation
        await redis.hSet(detailKey, {
          ...detailData,
          id: jobId,
          priority,
          status: 'ACTIVE',
          currentWorkerId: workerId,
          generation: String(generation),
          leaseExpiresAt: String(leaseExpiresAt),
        })
        await redis.zRem(sortedSet, jobId)
        await redis.zRem(ALL_PRIORITIES_SORTED_SET, jobId)
        return { jobId, generation, stats: await getQueueStats() }
      }
    }
    return { jobId: null, stats: await getQueueStats() }
  } catch (error) {
    console.error('Queue coordination error:', error)
    return { jobId: null, stats: await getQueueStats() }
  }
}

function randomWorkerSuffix(): string {
  return Math.random().toString(36).slice(2, 10)
}

/**
 * Release a claimed job back to waiting state (for retry)
 */
export async function releaseJob(jobId: string): Promise<boolean> {
  const redis = getRedisClient()
  const prisma = getPrismaClient()
  if (!redis) return false

  try {
    const detailKey = `job_queue:details:${jobId}`
    const detailData = await redis.hGetAll(detailKey)

    // Validate that this worker owns the lease before releasing
    const myWorkerId = `${process.pid}-${Date.now()}`
    if (detailData.currentWorkerId !== myWorkerId && detailData.currentWorkerId !== '') {
      console.error(`Release job failed: job ${jobId} is claimed by worker ${detailData.currentWorkerId}`)
      return false
    }

    // Mark back to WAITING in PostgreSQL with attempt reset using parameterized query
    await prisma.$executeRaw`
      UPDATE jobs SET status = 'WAITING', current_attempt = 0, error_message = NULL
      WHERE id = ${jobId}
    `

    // Re-add to the appropriate priority sorted set with FIFO ordering (older jobs first within same priority)
    // Since priority already dominates within its own sorted set, use the original createdAt timestamp for FIFO: older jobs rank higher
    const priority = detailData.priority as JobPriority || JobPriority.NORMAL
    const createdAt = detailData.createdAt ? parseInt(detailData.createdAt) : Date.now()
    const timestamp = createdAt
    const sortedSet = PRIORITY_SORTED_SETS[priority]

    await redis.hSet(detailKey, {
      id: jobId,
      type: detailData.type,
      priority,
      payload: detailData.payload,
      createdAt: detailData.createdAt,
      submittedBy: detailData.submittedBy,
      idempotencyKey: detailData.idempotencyKey,
    })

    await redis.zAdd(sortedSet, { score: -timestamp, value: jobId })
    await redis.del(detailKey)
    return true
  } catch (error) {
    console.error('Release job error:', error)
    return false
  }
}

/**
 * Mark a job as completed with result
 */
export async function completeJobRedis(
  jobId: string,
  result: Record<string, unknown>,
  workerId?: string,
  generation?: number,
): Promise<boolean> {
  const redis = getRedisClient()
  const prisma = getPrismaClient()
  if (!redis) return false

  try {
    const detailKey = `job_queue:details:${jobId}`
    const detailData = await redis.hGetAll(detailKey)

    const storedWorkerId = detailData.currentWorkerId
    const storedGeneration = Number(detailData.generation)
    if (!workerId || !generation || storedWorkerId !== workerId || storedGeneration !== generation) return false
    const updated = await prisma.$queryRaw<{ id: string }[]>`
      WITH completed_job AS (
        UPDATE jobs
        SET status = 'COMPLETED', result = ${JSON.stringify(result)}::jsonb, completed_at = NOW(),
            current_worker_id = NULL, lease_expires_at = NULL
        WHERE id = ${jobId} AND status = 'ACTIVE'
          AND current_worker_id = ${workerId} AND generation = ${generation}
        RETURNING id
      ),
      completed_attempt AS (
        UPDATE job_attempts
        SET status = 'COMPLETED', completed_at = NOW(), result = ${JSON.stringify(result)}::jsonb
        WHERE job_id = ${jobId} AND generation = ${generation}
          AND EXISTS (SELECT 1 FROM completed_job)
        RETURNING job_id
      )
      SELECT id FROM completed_job
    `
    if (updated.length === 0) return false
    const sortedSet = PRIORITY_SORTED_SETS[(detailData.priority as JobPriority) || JobPriority.NORMAL]
    await redis.zRem(sortedSet, jobId)
    await redis.zRem(ALL_PRIORITIES_SORTED_SET, jobId)
    await redis.del(detailKey)
    return true
  } catch (error) {
    console.error('Complete job error:', error)
    return false
  }
}

/**
 * Mark a job as failed with error message
 */
export async function failJobRedis(
  jobId: string,
  errorMessage: string,
  workerId?: string,
  generation?: number,
): Promise<boolean> {
  const redis = getRedisClient()
  const prisma = getPrismaClient()
  if (!redis) return false

  try {
    const detailKey = `job_queue:details:${jobId}`
    const detailData = await redis.hGetAll(detailKey)

    if (!workerId || !generation || detailData.currentWorkerId !== workerId ||
      Number(detailData.generation) !== generation) return false
    const transitioned = await prisma.$queryRaw<{ status: string; current_attempt: number }[]>`
      WITH failed_job AS (
        UPDATE jobs
        SET status = CASE WHEN current_attempt >= max_attempts THEN 'FAILED' ELSE 'WAITING' END,
            error_message = ${errorMessage},
            completed_at = CASE WHEN current_attempt >= max_attempts THEN NOW() ELSE NULL END,
            current_worker_id = NULL, lease_expires_at = NULL
        WHERE id = ${jobId} AND status = 'ACTIVE'
          AND current_worker_id = ${workerId} AND generation = ${generation}
        RETURNING id, status, current_attempt, payload, error_message
      ),
      failed_attempt AS (
        UPDATE job_attempts
        SET status = CASE WHEN failed_job.status = 'FAILED' THEN 'FAILED' ELSE 'RETRYING' END,
            completed_at = NOW(), error_message = ${errorMessage}
        FROM failed_job
        WHERE job_attempts.job_id = failed_job.id AND job_attempts.generation = ${generation}
        RETURNING job_attempts.job_id
      ),
      dead_letter AS (
        INSERT INTO dead_letter_jobs (
          id, job_id, original_payload, failure_reason, attempt_count, failed_at
        )
        SELECT ${randomUUID()}, id, payload, error_message, current_attempt, NOW()
        FROM failed_job
        WHERE status = 'FAILED'
        ON CONFLICT (job_id) DO UPDATE
        SET original_payload = EXCLUDED.original_payload,
            failure_reason = EXCLUDED.failure_reason,
            attempt_count = EXCLUDED.attempt_count,
            failed_at = EXCLUDED.failed_at
        RETURNING job_id
      )
      SELECT status, current_attempt FROM failed_job
    `
    const job = transitioned[0]
    if (!job) return false
    const finalAttempt = job.status === 'FAILED'
    if (finalAttempt) {
      await redis.zRem(PRIORITY_SORTED_SETS[(detailData.priority as JobPriority) || JobPriority.NORMAL], jobId)
      await redis.zRem(ALL_PRIORITIES_SORTED_SET, jobId)
      await redis.del(detailKey)
    } else {
      const timestamp = detailData.createdAt ? Number(detailData.createdAt) : Date.now()
      await redis.hSet(detailKey, {
        ...detailData,
        status: 'WAITING',
        currentWorkerId: '',
        leaseExpiresAt: '',
        currentAttempt: String(job.current_attempt),
        errorMessage,
      })
      await redis.zAdd(PRIORITY_SORTED_SETS[(detailData.priority as JobPriority) || JobPriority.NORMAL], { score: -timestamp, value: jobId })
      await redis.zAdd(ALL_PRIORITIES_SORTED_SET, { score: -timestamp, value: jobId })
    }
    return true
  } catch (error) {
    console.error('Fail job error:', error)
    return false
  }
}

/**
 * Get queue statistics from Redis and PostgreSQL
 */
export async function getQueueStats(): Promise<QueueStats> {
  const redis = getRedisClient()
  const prisma = getPrismaClient()
  try {

    const jobs = await prisma.$queryRaw<{ status: string; count: number }[]>`
      SELECT status, COUNT(*) as count FROM jobs GROUP BY status
    `

    // Map uppercase status values (from DB) to lowercase QueueStats keys
    const statusMap: Record<string, number> = {}
    for (const job of jobs) {
      // Convert status to lowercase to match QueueStats property names
      const key = job.status.toLowerCase()
      statusMap[key] = job.count
    }

    // Count waiting jobs from Redis's combined sorted set
    let waiting = statusMap['waiting'] || 0
    if (redis) {
      const count = await redis.zCard(ALL_PRIORITIES_SORTED_SET)
      waiting = Number(count) || 0
    }

    return {
      waiting,
      active: statusMap['active'] || 0,
      completed: statusMap['completed'] || 0,
      failed: statusMap['failed'] || 0,
      cancelled: statusMap['cancelled'] || 0,
    }
  } catch (error) {
    console.error('Get queue stats error:', error)
    return { waiting: 0, active: 0, completed: 0, failed: 0, cancelled: 0 }
  }
}

/**
 * Recover stalled jobs that have exceeded their lease expiration
 *
 * Scaps the Redis sorted set for ACTIVE jobs whose leaseExpiresAt timestamp
 * has passed, and releases them back to WAITING state with updated timestamps.
 * This prevents workers from holding jobs indefinitely and allows other workers
 * to pick them up.
 *
 * Uses conditional PostgreSQL state transitions with version-based race prevention:
 * Only releases a job if its current status is still ACTIVE (prevents concurrent
 * recovery processes from racing to release the same job).
 */
export async function recoverStalledJobs(): Promise<{ recovered: number, stats: QueueStats }> {
  const result = await reconcileRedisPostgres()
  return { recovered: result.reconciled, stats: result.stats }
}

/**
 * Reconcile Redis and PostgreSQL state after Redis restart or failure
 *
 * After a Redis restart, orphaned ACTIVE jobs (jobs claimed by workers but
 * no longer tracked in Redis) need to be released back to WAITING state.
 * This function scans PostgreSQL for ACTIVE jobs and releases them.
 */
export async function reconcileRedisPostgres(): Promise<{ reconciled: number, stats: QueueStats }> {
  const redis = getRedisClient()
  const prisma = getPrismaClient()
  if (!redis) return { reconciled: 0, stats: { waiting: 0, active: 0, completed: 0, failed: 0, cancelled: 0 } }

  const recovered = await prisma.$queryRaw<{ id: string }[]>`
    WITH expired_jobs AS (
      UPDATE jobs
      SET status = CASE WHEN current_attempt >= max_attempts THEN 'FAILED' ELSE 'WAITING' END,
          completed_at = CASE WHEN current_attempt >= max_attempts THEN NOW() ELSE NULL END,
          current_worker_id = NULL, lease_expires_at = NULL,
          error_message = COALESCE(error_message, 'Worker lease expired')
      WHERE status = 'ACTIVE' AND lease_expires_at <= NOW()
      RETURNING id, generation, status, current_attempt, payload, error_message
    ),
    expired_attempts AS (
      UPDATE job_attempts
      SET status = 'LEASE_EXPIRED', completed_at = NOW(),
          error_message = COALESCE(job_attempts.error_message, expired_jobs.error_message)
      FROM expired_jobs
      WHERE job_attempts.job_id = expired_jobs.id
        AND job_attempts.generation = expired_jobs.generation
      RETURNING job_attempts.job_id
    ),
    exhausted_jobs AS (
      INSERT INTO dead_letter_jobs (
        id, job_id, original_payload, failure_reason, attempt_count, failed_at
      )
      SELECT 'dlq-' || id, id, payload, error_message, current_attempt, NOW()
      FROM expired_jobs
      WHERE status = 'FAILED'
      ON CONFLICT (job_id) DO UPDATE
      SET original_payload = EXCLUDED.original_payload,
          failure_reason = EXCLUDED.failure_reason,
          attempt_count = EXCLUDED.attempt_count,
          failed_at = EXCLUDED.failed_at
      RETURNING job_id
    )
    SELECT id FROM expired_jobs
  `
  const waitingJobs = await prisma.$queryRaw<{
    id: string
    type: string
    priority: JobPriority
    payload: Record<string, unknown> | null
    created_at: Date
    submitted_by: string
    idempotency_key: string | null
    current_attempt: number
    max_attempts: number
    generation: number
  }[]>`
    SELECT id, type, priority, payload, created_at, submitted_by, idempotency_key,
      current_attempt, max_attempts, generation
    FROM jobs WHERE status = 'WAITING'
    ORDER BY created_at ASC
  `

  for (const job of waitingJobs) {
    const priority: JobPriority = Object.prototype.hasOwnProperty.call(PRIORITY_SORTED_SETS, job.priority)
      ? job.priority
      : JobPriority.NORMAL
    const createdAt = job.created_at instanceof Date ? job.created_at.getTime() : Date.now()
    const detailKey = `job_queue:details:${job.id}`
    await redis.hSet(detailKey, {
      id: job.id,
      type: job.type,
      priority,
      payload: JSON.stringify(job.payload ?? {}),
      createdAt: String(createdAt),
      submittedBy: job.submitted_by,
      idempotencyKey: job.idempotency_key ?? '',
      currentAttempt: String(job.current_attempt),
      maxAttempts: String(job.max_attempts),
      currentWorkerId: '',
      generation: String(job.generation),
      leaseExpiresAt: '',
      status: 'WAITING',
    })
    const score = -createdAt
    await redis.zAdd(PRIORITY_SORTED_SETS[priority], { score, value: job.id })
    await redis.zAdd(ALL_PRIORITIES_SORTED_SET, { score, value: job.id })
  }

  const stats = await getQueueStats()
  return { reconciled: recovered.length, stats }
}

/**
 * Add a job to the waiting queue
 */
export async function enqueueJob(jobData: {
  id: string
  type: string
  priority: JobPriority
  payload: Record<string, unknown>
  idempotencyKey?: string | null
  submittedBy: string
  maxAttempts?: number
}): Promise<boolean> {
  const redis = getRedisClient()
  const prisma = getPrismaClient()

  try {
    const now = Date.now()
    // Score format: -timestamp (negative ensures older jobs rank higher within
    // their per-priority sorted set, implementing FIFO ordering)
    // Priority already dominates within its own sorted set, so only timestamp matters
    const compositeScore = -now

    const detailData = {
      id: jobData.id,
      type: jobData.type,
      priority: jobData.priority,
      payload: JSON.stringify(jobData.payload),
      createdAt: now.toString(),
      submittedBy: jobData.submittedBy,
      idempotencyKey: jobData.idempotencyKey || '',
      currentAttempt: '0',
      maxAttempts: String(jobData.maxAttempts ?? 5),
      status: 'WAITING',
      /** Current worker ID claiming this job (empty = no active lease) */
      currentWorkerId: '',
      /** Generation/fencing token - increments on each claim to prevent stale workers
        * from completing reclaimed jobs; the generation is checked before completion */
      generation: '0',
    }

    // Persist first so Redis outages can be repaired from the durable queue.
    await prisma.$executeRaw`
      INSERT INTO jobs (
        id, type, priority, payload, status, current_attempt, max_attempts,
        idempotency_key, error_message, result, created_at, submitted_by, completed_at
      ) VALUES (
        ${jobData.id}, ${jobData.type}, ${jobData.priority}, ${JSON.stringify(jobData.payload)}::jsonb, 'WAITING', 0, ${jobData.maxAttempts ?? 5},
        ${jobData.idempotencyKey}, NULL, NULL, ${new Date()}, ${jobData.submittedBy}, NULL
      )
      ON CONFLICT (id) DO NOTHING
    `

    if (!redis) return false
    const detailKey = `job_queue:details:${jobData.id}`
    await redis.hSet(detailKey, detailData)
    const sortedSet = PRIORITY_SORTED_SETS[jobData.priority]
    await redis.zAdd(sortedSet, { score: compositeScore, value: jobData.id })
    await redis.zAdd(ALL_PRIORITIES_SORTED_SET, { score: compositeScore, value: jobData.id })
    return true
  } catch (error) {
    console.error('Enqueue job error:', error)
    throw error
  }
}