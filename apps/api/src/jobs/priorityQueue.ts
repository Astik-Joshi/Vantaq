import {
  JobPriority,
  JobStatus,
  JobRecord,
} from './jobTypes'
import { jobRepository } from './jobStore'

// Redis client accessed via global (configured at app startup)
// Note: We read from globalThis each time to support test mocking
const g = globalThis as Record<string, unknown>

/**
 * Priority-aware job selection from the waiting queue
 * Redis-backed coordination with PostgreSQL as durable truth
 *
 * Uses separate sorted sets per priority level for strict ordering:
 * - job_queue:waiting:critical
 * - job_queue:waiting:high
 * - job_queue:waiting:normal
 * - job_queue:waiting:low
 *
 * Within each priority, jobs are ordered by timestamp (negated for FIFO:
 * older jobs rank higher in descending order).
 */

/**
 * Get the Redis sorted set key for a given priority
 */
function getPriorityQueueKey(priority: JobPriority): string {
  return `job_queue:waiting:${priority.toLowerCase()}`
}

/**
 * Get the Redis client with proper typing
 * Reads from globalThis each time to support test mocking
 */
function getRedis(): import('redis').RedisClientType | null {
  const globalRedis = g.redis as import('redis').RedisClientType | undefined
  if (globalRedis === undefined || globalRedis === null) {
    return null
  }
  return globalRedis
}

/**
 * Push a job to the waiting queue with its priority
 */
export async function enqueueJob(job: JobRecord): Promise<void> {
  const redisClient = getRedis()
  if (!redisClient) return
  const key = getPriorityQueueKey(job.priority)
  // Negate timestamp for FIFO: older jobs = higher score = popped first
  const score = -job.createdAt.getTime()

  await redisClient.zAdd(key, { score, value: job.id })
}

/**
 * Pop the highest-priority job from the waiting queue
 * Scans priority levels in order: CRITICAL -> HIGH -> NORMAL -> LOW
 */
export async function dequeueJob(): Promise<JobRecord | null> {
  const redisClient = getRedis()
  if (!redisClient) {
    console.warn('[PriorityQueue] Redis not available, cannot dequeue')
    return null
  }

  const priorities: JobPriority[] = ['CRITICAL', 'HIGH', 'NORMAL', 'LOW']

  for (const priority of priorities) {
    const key = getPriorityQueueKey(priority)
    // zPopMin returns [{ value: string, score: number }] | null
    const result = await redisClient.zPopMin(key)

    if (result && 'value' in result && result.value !== undefined) {
      const jobId = result.value
      // Fetch full job record from PostgreSQL
      const job = await jobRepository.findById(jobId)
      return job
    }
  }

  return null
}

/**
 * Get the count of waiting jobs per priority
 */
export async function getQueueCounts(): Promise<Record<JobPriority, number>> {
  const counts: Record<JobPriority, number> = {
    CRITICAL: 0,
    HIGH: 0,
    NORMAL: 0,
    LOW: 0,
  }

  const redisClient = getRedis()
  if (!redisClient) {
    return counts
  }

  const priorities: JobPriority[] = ['CRITICAL', 'HIGH', 'NORMAL', 'LOW']

  for (const priority of priorities) {
    const key = getPriorityQueueKey(priority)
    counts[priority] = await redisClient.zCard(key)
  }

  return counts
}

/**
 * Remove a specific job from the waiting queue
 */
export async function removeFromQueue(jobId: string): Promise<void> {
  const redisClient = getRedis()
  if (!redisClient) return

  const priorities: JobPriority[] = ['CRITICAL', 'HIGH', 'NORMAL', 'LOW']

  for (const priority of priorities) {
    const key = getPriorityQueueKey(priority)
    await redisClient.zRem(key, jobId)
  }
}

/**
 * Re-queue a job (e.g., after retry or priority change)
 */
export async function requeueJob(job: JobRecord): Promise<void> {
  await removeFromQueue(job.id)
  await enqueueJob(job)
}

/**
 * Get the next job without removing it (peek)
 */
export async function peekQueue(): Promise<JobRecord | null> {
  const redisClient = getRedis()
  if (!redisClient) return null

  const priorities: JobPriority[] = ['CRITICAL', 'HIGH', 'NORMAL', 'LOW']

  for (const priority of priorities) {
    const key = getPriorityQueueKey(priority)
    const result = await redisClient.zRange(key, 0, 0)

    if (result.length > 0) {
      const jobId = result[0]
      const job = await jobRepository.findById(jobId)
      return job
    }
  }

  return null
}

/**
 * Get paginated list of jobs in waiting queue
 */
export async function listWaitingJobs(
  offset = 0,
  limit = 50
): Promise<JobRecord[]> {
  const redisClient = getRedis()
  if (!redisClient) return []

  const priorities: JobPriority[] = ['CRITICAL', 'HIGH', 'NORMAL', 'LOW']
  const allJobs: JobRecord[] = []

  for (const priority of priorities) {
    const key = getPriorityQueueKey(priority)
    // Get job IDs in priority order (score ascending = oldest first)
    const jobIds = await redisClient.zRange(key, offset, offset + limit - 1)

    for (const jobId of jobIds) {
      const job = await jobRepository.findById(jobId)
      if (job) allJobs.push(job)
    }

    if (allJobs.length >= limit) break
  }

  return allJobs.slice(0, limit)
}

/**
 * Clear all waiting queues (for testing/cleanup)
 */
export async function clearWaitingQueues(): Promise<void> {
  const redisClient = getRedis()
  if (!redisClient) return

  const priorities: JobPriority[] = ['CRITICAL', 'HIGH', 'NORMAL', 'LOW']

  for (const priority of priorities) {
    const key = getPriorityQueueKey(priority)
    await redisClient.del(key)
  }
}

export const priorityQueue = {
  enqueueJob,
  dequeueJob,
  getQueueCounts,
  removeFromQueue,
  requeueJob,
  peekQueue,
  listWaitingJobs,
  clearWaitingQueues,
}