import { prisma } from '../lib/prisma'
import {
  claimNextJob,
  completeJobRedis,
  failJobRedis,
  releaseJob,
  getQueueStats,
  recoverStalledJobs
} from './queueCoordinator'
import { JobPriority, JobStatus, JobRecord } from './jobTypes'
import { jobRepository } from './jobStore'
import { advanceWorkflowExecution } from '../workflows/workflowExecutor'

/**
 * Get Redis client from global scope (runtime check for testability)
 */
function getRedisClient(): any {
  const g = globalThis as Record<string, unknown>
  return g.redis
}

/**
 * Job Worker Process
 *
 * This independent process:
 * 1. Registers its identity and configurable concurrency
 * 2. Polls for waiting jobs with priority-aware selection
 * 3. Claims jobs and executes handlers
 * 4. Reports status and heartbeats
 * 5. Supports graceful shutdown
 *
 * Uses Redis for coordination, PostgreSQL as durable source of truth
 */

interface WorkerConfig {
  id: string
  name: string
  concurrency: number
  heartbeatInterval: number
  pollInterval: number
  projectId?: string
  processId?: string
  signal?: AbortSignal
  jobTimeoutMs?: number
}

interface JobHandler {
  (job: JobRecord): Promise<Record<string, unknown>>
  name: string
}

/**
 * Handlers are registered by the application before the worker starts.
 */
const jobHandlers: Record<string, JobHandler> = {}

async function registerWorkerRecord(config: WorkerConfig): Promise<void> {
  try {
    await prisma.$executeRaw`
      INSERT INTO "Worker" (
        "id", "workerId", "name", "status", "projectId", "lastHeartbeat",
        "concurrency", "activeJobs", "processedJobs", "succeededJobs", "failedJobs",
        "startedAt", "processId", "updatedAt"
      )
      VALUES (
        gen_random_uuid(), ${config.id}, ${config.name}, 'ONLINE',
        ${config.projectId ?? null}, NOW(), ${config.concurrency}, 0, 0, 0, 0,
        NOW(), ${config.processId ?? String(process.pid)}, NOW()
      )
      ON CONFLICT ("workerId") DO UPDATE SET
        "name" = EXCLUDED."name",
        "status" = 'ONLINE'::"WorkerStatus",
        "projectId" = CASE
          WHEN "Worker"."projectId" IS NULL THEN EXCLUDED."projectId"
          ELSE "Worker"."projectId"
        END,
        "lastHeartbeat" = NOW(),
        "concurrency" = EXCLUDED."concurrency",
        "processId" = EXCLUDED."processId",
        "updatedAt" = NOW()
    `
  } catch (error) {
    console.error(`Worker registration unavailable:`, error)
  }

  await writeWorkerRedis(config, 0)
}

async function writeWorkerRedis(config: WorkerConfig, activeJobs: number): Promise<void> {
  try {
    const redisClient = getRedisClient()
    if (!redisClient) return
    const key = `worker:heartbeat:${config.id}`
    await redisClient.hSet(key, {
      workerId: config.id,
      name: config.name,
      projectId: config.projectId ?? '',
      activeJobs: String(activeJobs),
      lastHeartbeat: String(Date.now()),
    })
    if (typeof redisClient.expire === 'function') {
      await redisClient.expire(key, Math.max(30, Math.ceil(config.heartbeatInterval / 1000) * 5))
    }
  } catch (error) {
    console.error(`Worker heartbeat unavailable for ${config.id}:`, error)
  }
}

async function heartbeatWorker(config: WorkerConfig, activeJobs: number): Promise<void> {
  await Promise.all([
    (async () => {
      try {
        await prisma.$executeRaw`
          UPDATE "Worker"
          SET "status" = CASE WHEN ${activeJobs} > 0 THEN 'BUSY'::"WorkerStatus" ELSE 'ONLINE'::"WorkerStatus" END,
              "activeJobs" = ${activeJobs},
              "lastHeartbeat" = NOW(),
              "updatedAt" = NOW()
          WHERE "workerId" = ${config.id}
        `
      } catch (error) {
        console.error(`Worker heartbeat unavailable for ${config.id}:`, error)
      }
    })(),
    writeWorkerRedis(config, activeJobs),
  ])
}

async function deregisterWorker(config: WorkerConfig): Promise<void> {
  try {
    await prisma.$executeRaw`
      UPDATE "Worker"
      SET "status" = 'OFFLINE'::"WorkerStatus", "activeJobs" = 0, "updatedAt" = NOW()
      WHERE "workerId" = ${config.id}
    `
  } catch (error) {
    console.error(`Worker deregistration unavailable for ${config.id}:`, error)
  }
  try {
    const redisClient = getRedisClient()
    if (redisClient) await redisClient.del(`worker:heartbeat:${config.id}`)
  } catch (error) {
    console.error(`Worker Redis deregistration unavailable for ${config.id}:`, error)
  }
}

async function recordJobOutcome(
  config: WorkerConfig,
  succeeded: boolean,
): Promise<void> {
  try {
    await prisma.$executeRaw`
      UPDATE "Worker"
      SET "processedJobs" = "processedJobs" + 1,
          "succeededJobs" = "succeededJobs" + ${succeeded ? 1 : 0},
          "failedJobs" = "failedJobs" + ${succeeded ? 0 : 1},
          "updatedAt" = NOW()
      WHERE "workerId" = ${config.id}
    `
  } catch (error) {
    console.error(`Worker job statistics unavailable for ${config.id}:`, error)
  }
}

/**
 * Worker process main loop
 */
export async function startWorker(config: WorkerConfig): Promise<void> {
  console.log(`Worker ${config.name} (${config.id}) starting with concurrency ${config.concurrency}`)

  let running = true
  let activeJobs = 0
  let shutdownRequested = false
  await registerWorkerRecord(config)

  // Graceful shutdown handler
  const shutdown = async (): Promise<void> => {
    if (shutdownRequested) return
    shutdownRequested = true
    running = false
    console.log(`Worker ${config.name} shutting down...`)

    // Wait for active jobs to complete or force release
    if (activeJobs > 0) {
      console.log(`Waiting for ${activeJobs} active jobs to complete...`)
      const deadline = Date.now() + 30000
      while (activeJobs > 0 && Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 100))
      }
    }

    await deregisterWorker(config)
    console.log(`Worker ${config.name} shutdown complete`)
  }

  // Process SIGTERM/SIGINT - signal handlers for graceful shutdown
  // Note: process.exit() is intentionally not called here to allow testing
  // In production, an external process manager (PM2, systemd, etc.) handles the exit
  const shutdownHandlers = {
    async handleShutdown(): Promise<void> {
      await shutdown()
    }
  }

  const onSigterm = () => { void shutdownHandlers.handleShutdown() }
  const onSigint = () => { void shutdownHandlers.handleShutdown() }
  const onAbort = () => { void shutdown() }
  process.on('SIGTERM', onSigterm)
  process.on('SIGINT', onSigint)
  config.signal?.addEventListener('abort', onAbort, { once: true })
  if (config.signal?.aborted) onAbort()

  // Stalled job recovery tracking
  // Run recoverStalledJobs every recoveryInterval to clean up expired leases
  const recoveryInterval = 30000 // 30 seconds
  let lastRecovery = Date.now()

  // Heartbeat tracking
  let lastHeartbeat = 0

  while (running) {
    try {
      const heartbeatNow = Date.now()
      if (heartbeatNow - lastHeartbeat >= config.heartbeatInterval) {
        await heartbeatWorker(config, activeJobs)
        lastHeartbeat = heartbeatNow
      }

      // Claim next job (up to concurrency limit)
      const claimPromises: Promise<{ jobId: string | null, generation?: number, stats: any }>[] = []

      const concurrency = Math.min(config.concurrency - activeJobs, 5) // Max 5 per batch

      for (let i = 0; i < concurrency; i++) {
        claimPromises.push(claimNextJob(undefined, config.id))
      }

      const claims = await Promise.all(claimPromises)

      // Process claimed jobs
      await Promise.all(claims.filter(claim => claim.jobId).map(async claim => {
        activeJobs++
        try {
          const job = await jobRepository.findById(claim.jobId!)
          if (!job) {
            if (claim.generation !== undefined) {
              await failJobRedis(claim.jobId!, 'Job not found in database', config.id, claim.generation)
            }
            return
          }

          let handler = jobHandlers[job.type]
          if (job.type === 'workflow-task') {
            const payload = job.payload
            const taskHandlerName = typeof payload.taskHandler === 'string' ? payload.taskHandler : ''
            const taskHandler = jobHandlers[taskHandlerName]
            if (!taskHandler) throw new Error(`Workflow task handler is not registered: ${taskHandlerName}`)
            handler = async currentJob => taskHandler({
              ...currentJob,
              type: taskHandlerName,
              payload: payload.taskInput && typeof payload.taskInput === 'object'
                ? payload.taskInput as Record<string, unknown>
                : {},
            })
          }
          if (!handler) throw new Error(`Job handler is not registered: ${job.type}`)

          const renewalInterval = Math.max(1000, Math.floor(config.heartbeatInterval / 3))
          const renewLease = async () => {
            if (claim.generation === undefined) return
            const renewed = await prisma.$executeRaw`
              UPDATE jobs SET lease_expires_at = NOW() + INTERVAL '60 seconds'
              WHERE id = ${claim.jobId} AND status = 'ACTIVE'
                AND current_worker_id = ${config.id} AND generation = ${claim.generation}
            `
            if (Number(renewed) > 0) {
              const detailKey = `job_queue:details:${claim.jobId}`
              const redisClient = getRedisClient()
              const detailData = await redisClient.hGetAll(detailKey)
              if (detailData.currentWorkerId === config.id &&
                Number(detailData.generation) === claim.generation) {
                await redisClient.hSet(detailKey, 'leaseExpiresAt', String(Date.now() + 60000))
              }
            }
          }
          const renewalTimer = setInterval(() => {
            void renewLease().catch(error => console.error(`Lease renewal failed for ${claim.jobId}:`, error))
          }, renewalInterval)
          let timeout: ReturnType<typeof setTimeout> | undefined
          try {
            const executionTimeout = config.jobTimeoutMs ?? Math.max(60000, config.heartbeatInterval * 2)
            const result = await Promise.race([
              handler(job),
              new Promise<never>((_, reject) => {
                timeout = setTimeout(() => reject(new Error(`Execution timed out after ${executionTimeout}ms`)), executionTimeout)
              }),
            ])
            const completed = claim.generation !== undefined &&
              await completeJobRedis(claim.jobId!, result, config.id, claim.generation)
            if (!completed) {
              console.warn(`Completion was not accepted for job ${claim.jobId} at generation ${claim.generation}`)
            } else {
              await recordJobOutcome(config, true)
            }
            if (completed && job.type === 'workflow-task') {
              try {
                await advanceWorkflowExecution()
              } catch (workflowError) {
                console.error('Failed to advance workflows after task completion:', workflowError)
              }
            }
          } finally {
            clearInterval(renewalTimer)
            if (timeout) clearTimeout(timeout)
          }
        } catch (error) {
          console.error(`Job ${claim.jobId} execution error:`, error)
          await recordJobOutcome(config, false)
          if (claim.generation !== undefined) {
            await failJobRedis(
              claim.jobId!,
              error instanceof Error ? error.message : 'Unknown error',
              config.id,
              claim.generation,
            )
          }
        } finally {
          activeJobs--
        }
      }))

      // Heartbeat
      lastHeartbeat = Date.now()

      try {
        await advanceWorkflowExecution()
      } catch (workflowError) {
        console.error('Workflow recovery tick failed:', workflowError)
      }

      // Recover stalled jobs periodically
      const now = Date.now()
      if (now - lastRecovery >= recoveryInterval) {
        const recoveryResult = await recoverStalledJobs()
        if (recoveryResult.recovered > 0) {
          console.log(`Recovered ${recoveryResult.recovered} stalled jobs`)
        }
        lastRecovery = now
      }

      // Wait before next poll cycle
      await new Promise(resolve => setTimeout(resolve, config.pollInterval))

    } catch (error) {
      console.error('Worker loop error:', error)
      await new Promise(resolve => setTimeout(resolve, config.pollInterval))
    }
  }

  process.off('SIGTERM', onSigterm)
  process.off('SIGINT', onSigint)
  config.signal?.removeEventListener('abort', onAbort)
  await shutdown()
}

/**
 * Register a job handler for a specific type
 */
export function registerJobHandler(
  type: string,
  handler: (job: JobRecord) => Promise<Record<string, unknown>>
): void {
  jobHandlers[type] = handler
  console.log(`Job handler registered for type: ${type}`)
}

/**
 * Get current worker status
 */
export async function getWorkerStatus(config: WorkerConfig): Promise<{
  running: boolean
  activeJobs: number
  totalProcessed: number
  lastHeartbeat: Date
  queueStats: Awaited<ReturnType<typeof getQueueStats>>
}> {
  try {
    const queueStats = await getQueueStats()
    let activeJobs = 0
    let totalProcessed = 0
    let lastHeartbeat = new Date()
    try {
      if (typeof (prisma as any).$queryRaw === 'function') {
        const rows = await (prisma as any).$queryRaw`
          SELECT "activeJobs", "processedJobs", "lastHeartbeat"
          FROM "Worker"
          WHERE "workerId" = ${config.id}
          LIMIT 1
        `
        if (rows.length > 0) {
          activeJobs = Number(rows[0].activeJobs ?? 0)
          totalProcessed = Number(rows[0].processedJobs ?? 0)
          lastHeartbeat = rows[0].lastHeartbeat ? new Date(rows[0].lastHeartbeat) : new Date()
        }
      }
    } catch (error) {
      console.error(`Failed to read persisted worker status for ${config.id}:`, error)
    }
    return {
      running: true,
      activeJobs,
      totalProcessed,
      lastHeartbeat,
      queueStats
    }
  } catch (error) {
    console.error('Failed to get queue stats:', error)
    return {
      running: true,
      activeJobs: 0,
      totalProcessed: 0,
      lastHeartbeat: new Date(),
      queueStats: {
        waiting: 0,
        active: 0,
        completed: 0,
        failed: 0,
        cancelled: 0
      }
    }
  }
}