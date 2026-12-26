import { Request, Response } from 'express'
import { prisma } from '../lib/prisma'
import { authenticate } from '../middleware/authMiddleware'

const STALE_HEARTBEAT_MS = 45_000

type WorkerRow = {
  id: string
  workerId: string
  name: string | null
  status: string
  projectId: string | null
  lastHeartbeat: Date | null
  concurrency: number
  activeJobs: number
  processedJobs: number
  succeededJobs: number
  failedJobs: number
  startedAt: Date
  processId: string | null
  updatedAt: Date
}

async function getWorkerRows(userId: string, requestedProjectId?: string): Promise<WorkerRow[] | null> {
  if (requestedProjectId) {
    const project = await prisma.project.findUnique({
      where: { id: requestedProjectId },
      select: { id: true, ownerId: true },
    })
    if (!project || project.ownerId !== userId) return null
  }

  if (requestedProjectId) {
    return prisma.$queryRaw<WorkerRow[]>`
      SELECT w."id", w."workerId", w."name", w."status", w."projectId", w."lastHeartbeat",
             w."concurrency", w."activeJobs", w."processedJobs", w."succeededJobs", w."failedJobs",
             w."startedAt", w."processId", w."updatedAt"
      FROM "Worker" w
      JOIN "Project" p ON p."id" = w."projectId"
      WHERE p."ownerId" = ${userId} AND w."projectId" = ${requestedProjectId}
    `
  }

  return prisma.$queryRaw<WorkerRow[]>`
    SELECT w."id", w."workerId", w."name", w."status", w."projectId", w."lastHeartbeat",
           w."concurrency", w."activeJobs", w."processedJobs", w."succeededJobs", w."failedJobs",
           w."startedAt", w."processId", w."updatedAt"
    FROM "Worker" w
    JOIN "Project" p ON p."id" = w."projectId"
    WHERE p."ownerId" = ${userId}
  `
}

async function getActiveJobDetails(workerId: string): Promise<Array<{ id: string; title: string; status: string }>> {
  return prisma.$queryRaw<Array<{ id: string; title: string; status: string }>>`
    SELECT "id", "title", "status"::text AS "status"
    FROM "jobs"
    WHERE "current_worker_id" = ${workerId} AND "status" = 'ACTIVE'
  `
}

function deriveWorkerStatus(worker: WorkerRow): {
  status: 'online' | 'offline' | 'busy' | 'idle' | 'unhealthy'
  lastHeartbeat: string | null
} {
  const lastHeartbeat = worker.lastHeartbeat ? new Date(worker.lastHeartbeat) : null
  if (!lastHeartbeat) return { status: 'offline', lastHeartbeat: null }
  if (Date.now() - lastHeartbeat.getTime() > STALE_HEARTBEAT_MS) {
    return { status: 'unhealthy', lastHeartbeat: lastHeartbeat.toISOString() }
  }
  if (worker.status === 'OFFLINE') return { status: 'offline', lastHeartbeat: lastHeartbeat.toISOString() }
  if (worker.activeJobs > 0) return { status: 'busy', lastHeartbeat: lastHeartbeat.toISOString() }
  return { status: 'idle', lastHeartbeat: lastHeartbeat.toISOString() }
}

function toWorkerView(worker: WorkerRow) {
  const derived = deriveWorkerStatus(worker)
  return {
    id: worker.workerId,
    name: worker.name,
    status: derived.status,
    concurrency: worker.concurrency,
    activeJobs: worker.activeJobs,
    totalProcessed: worker.processedJobs,
    succeededJobs: worker.succeededJobs,
    failedJobs: worker.failedJobs,
    lastHeartbeat: derived.lastHeartbeat,
    startedAt: new Date(worker.startedAt).toISOString(),
    processId: worker.processId,
    projectId: worker.projectId,
  }
}

async function getSubmitterQueueCounts(userId: string) {
  const rows = await prisma.$queryRaw<{ status: string; count: bigint }[]>`
    SELECT status, COUNT(*) AS count FROM jobs
    WHERE submitted_by = ${userId}
    GROUP BY status
  `
  const counts: Record<string, number> = Object.fromEntries(
    rows.map(row => [row.status.toLowerCase(), Number(row.count)]),
  )
  return {
    waiting: counts.waiting ?? 0,
    active: counts.active ?? 0,
    completed: counts.completed ?? 0,
    failed: counts.failed ?? 0,
    cancelled: counts.cancelled ?? 0,
  }
}

/**
 * Worker API routes
 *
 * All endpoints require authentication (userId from JWT)
 *
 * GET /api/v1/workers/stats - Get worker statistics
 * GET /api/v1/workers/listing - List workers with status
 * GET /api/v1/workers/:id - Get worker details by ID
 */

export async function getWorkerStatsHandler(req: Request, res: Response) {
  try {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        error: 'Authentication required'
      })
    }

    const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : undefined
    const rows = await getWorkerRows(req.user.userId, projectId)
    if (rows === null) return res.status(404).json({ success: false, error: 'Project not found or unauthorized' })
    const views = rows.map(toWorkerView)
    const queueStats = await getSubmitterQueueCounts(req.user.userId)
    const stats = {
      total: views.length,
      online: views.filter(worker => worker.status === 'online' || worker.status === 'idle' || worker.status === 'busy').length,
      offline: views.filter(worker => worker.status === 'offline').length,
      unhealthy: views.filter(worker => worker.status === 'unhealthy').length,
      busy: views.filter(worker => worker.status === 'busy').length,
      idle: views.filter(worker => worker.status === 'idle').length,
      queueStats: {
        waiting: queueStats.waiting,
        active: queueStats.active,
        completed: queueStats.completed,
        failed: queueStats.failed,
        cancelled: queueStats.cancelled,
      }
    }

    return res.status(200).json({
      success: true,
      data: stats
    })
  } catch (error) {
    console.error('Worker stats route error:', error)
    return res.status(500).json({
      success: false,
      error: 'Internal server error'
    })
  }
}

export async function getWorkerListingHandler(req: Request, res: Response) {
  try {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        error: 'Authentication required'
      })
    }

    const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : undefined
    const page = Math.max(1, Number.parseInt(String(req.query.page ?? '1'), 10) || 1)
    const limit = Math.min(100, Math.max(1, Number.parseInt(String(req.query.limit ?? '10'), 10) || 10))
    const rows = await getWorkerRows(req.user.userId, projectId)
    if (rows === null) return res.status(404).json({ success: false, error: 'Project not found or unauthorized' })
    const allWorkers = rows.map(toWorkerView)
    const skip = (page - 1) * limit
    const workers = allWorkers.slice(skip, skip + limit)

    return res.status(200).json({
      success: true,
      data: {
        total: allWorkers.length,
        page,
        limit,
        totalPages: Math.ceil(allWorkers.length / limit),
        workers
      }
    })
  } catch (error) {
    console.error('Worker listing route error:', error)
    return res.status(500).json({
      success: false,
      error: 'Internal server error'
    })
  }
}

export async function getWorkerDetailHandler(req: Request, res: Response) {
  try {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        error: 'Authentication required'
      })
    }

    const workerId = req.params.id as string
    const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : undefined
    const rows = await getWorkerRows(req.user.userId, projectId)
    if (rows === null) return res.status(404).json({ success: false, error: 'Project not found or unauthorized' })
    const row = rows.find(worker => worker.workerId === workerId)
    if (!row) return res.status(404).json({ success: false, error: 'Worker not found' })

    const worker = toWorkerView(row)
    const currentJobs = await getActiveJobDetails(workerId)

    return res.status(200).json({
      success: true,
      data: { ...worker, currentJobs }
    })
  } catch (error) {
    console.error('Worker detail route error:', error)
    return res.status(500).json({
      success: false,
      error: 'Internal server error'
    })
  }
}

export function registerWorkerRoutes(app: any) {
  app.get('/api/v1/workers/stats', authenticate, getWorkerStatsHandler)
  app.get('/api/v1/workers/listing', authenticate, getWorkerListingHandler)
  app.get('/api/v1/workers/:id', authenticate, getWorkerDetailHandler)
}