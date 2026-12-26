import { Request, Response } from 'express'

// Type augmentation for authenticated user (defined in server.ts)
declare global {
  namespace Express {
    interface Request {
      user?: { userId: string; email: string }
    }
  }
}

import { prisma } from '../lib/prisma'
import { JobPriority, JobStatus, JobRecord } from './jobTypes'
import { authenticate } from '../middleware/authMiddleware'
import { recoverStalledJobs, reconcileRedisPostgres } from './queueCoordinator'
import { enqueueJob } from './queueCoordinator'
import { removeFromQueue } from './priorityQueue'

/**
 * Queue API routes
 *
 * All endpoints require authentication (userId from JWT)
 *
 * GET /api/v1/queues/stats - Get queue statistics
 * GET /api/v1/queues/listing - List jobs in queue with pagination
 * GET /api/v1/queues/:priority - Get jobs for specific priority
 */

export async function getQueueStatsHandler(req: Request, res: Response) {
  try {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        error: 'Authentication required'
      })
    }

    const jobs = await prisma.$queryRaw<{ status: string; count: bigint }[]>`
      SELECT status, COUNT(*) AS count FROM jobs
      WHERE submitted_by = ${req.user.userId}
      GROUP BY status
    `
    const priorities = await prisma.$queryRaw<{ priority: string; count: bigint }[]>`
      SELECT priority, COUNT(*) AS count FROM jobs
      WHERE submitted_by = ${req.user.userId} AND status = 'WAITING'
      GROUP BY priority
    `
    const counts: Record<string, number> = Object.fromEntries(
      jobs.map(job => [job.status.toLowerCase(), Number(job.count)]),
    )
    const queueStats = {
      waiting: counts.waiting ?? 0,
      active: counts.active ?? 0,
      completed: counts.completed ?? 0,
      failed: counts.failed ?? 0,
      cancelled: counts.cancelled ?? 0,
    }

    const stats = {
      total: queueStats.waiting + queueStats.active + queueStats.completed + queueStats.failed + queueStats.cancelled,
      waiting: queueStats.waiting,
      active: queueStats.active,
      completed: queueStats.completed,
      failed: queueStats.failed,
      cancelled: queueStats.cancelled,
      priorityBreakdown: Object.fromEntries(
        priorities.map(row => [row.priority, Number(row.count)]),
      ) as Record<string, number>
    }

    return res.status(200).json({
      success: true,
      data: stats
    })
  } catch (error) {
    console.error('Queue stats route error:', error)
    return res.status(500).json({
      success: false,
      error: 'Internal server error'
    })
  }
}

export async function getQueueListingHandler(req: Request, res: Response) {
  try {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        error: 'Authentication required'
      })
    }

    const { searchParams } = new URL(req.originalUrl, 'http://localhost')
    const page = parseInt(searchParams.get('page') || '1')
    const limit = parseInt(searchParams.get('limit') || '20')
    if (!Number.isInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1 || limit > 100) {
      return res.status(400).json({ success: false, error: 'Invalid pagination parameters' })
    }

    // Validate status parameter against allowed values
    const statusParam = searchParams.get('status')
    const validStatuses = [JobStatus.WAITING, JobStatus.DELAYED, JobStatus.ACTIVE, JobStatus.COMPLETED, JobStatus.FAILED, JobStatus.CANCELLED] as const
    if (statusParam && !validStatuses.includes(statusParam as JobStatus)) {
      return res.status(400).json({ success: false, error: 'Invalid status' })
    }
    const status = statusParam && validStatuses.includes(statusParam as any) ? statusParam as JobStatus : null

    // Validate priority parameter against allowed values
    const priorityParam = searchParams.get('priority')
    const validPriorities = [JobPriority.CRITICAL, JobPriority.HIGH, JobPriority.NORMAL, JobPriority.LOW] as const
    if (priorityParam && !validPriorities.includes(priorityParam as JobPriority)) {
      return res.status(400).json({ success: false, error: 'Invalid priority' })
    }
    const priority = priorityParam && validPriorities.includes(priorityParam as any) ? priorityParam as JobPriority : null

    // Escape special LIKE pattern characters in search to prevent pattern injection
    const search = searchParams.get('search') || ''
    const escapeLikePattern = (pattern: string): string => {
      return pattern.replace(/[%_\\]/g, '\\$&')
    }

    // Build query based on filters
    let whereClause = 'WHERE submitted_by = $1'
    const params: (string | number)[] = [req.user.userId]

    if (status) {
      whereClause += ` AND status = $${params.length + 1}`
      params.push(status)
    }
    if (priority) {
      whereClause += ` AND priority = $${params.length + 1}`
      params.push(priority)
    }
    if (search) {
      const escapedSearch = escapeLikePattern(search)
      whereClause += ` AND (id ILIKE $${params.length + 1} OR type ILIKE $${params.length + 1})`
      params.push(`%${escapedSearch}%`)
    }

    // Count total
    const countResult = await prisma.$queryRawUnsafe<{ count: bigint }[]>(
      `SELECT COUNT(*) as count FROM jobs ${whereClause}`,
      ...params
    )
    const total = Number(countResult[0]?.count || 0)
    const totalPages = Math.ceil(total / limit)

    // Fetch paginated results
    const offset = (page - 1) * limit
    const jobs = await prisma.$queryRawUnsafe<Array<{
      id: string
      type: string
      priority: JobPriority
      status: JobStatus
      payload: Record<string, unknown> | null
      currentAttempt: number
      maxAttempts: number
      idempotencyKey: string | null
      errorMessage: string | null
      result: Record<string, unknown> | null
      completedAt: Date | null
      createdAt: Date
      submittedBy: string
    }>>(
      `SELECT id, type, priority, status, payload,
        current_attempt AS "currentAttempt", max_attempts AS "maxAttempts",
        idempotency_key AS "idempotencyKey", error_message AS "errorMessage",
        result, completed_at AS "completedAt", created_at AS "createdAt",
        submitted_by AS "submittedBy"
      FROM jobs ${whereClause} ORDER BY created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      ...params, limit, offset
    )

    return res.status(200).json({
      success: true,
      data: {
        total,
        page,
        limit,
        totalPages,
        jobs
      }
    })
  } catch (error) {
    console.error('Queue listing route error:', error)
    return res.status(500).json({
      success: false,
      error: 'Internal server error'
    })
  }
}

export async function getQueuePriorityHandler(req: Request, res: Response) {
  try {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        error: 'Authentication required'
      })
    }

    const priority = req.params.priority as JobPriority
    const validPriorities = [JobPriority.CRITICAL, JobPriority.HIGH, JobPriority.NORMAL, JobPriority.LOW]

    if (!validPriorities.includes(priority)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid priority'
      })
    }

    const { searchParams } = new URL(req.originalUrl, 'http://localhost')
    const page = parseInt(searchParams.get('page') || '1')
    const limit = parseInt(searchParams.get('limit') || '20')
    if (!Number.isInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1 || limit > 100) {
      return res.status(400).json({ success: false, error: 'Invalid pagination parameters' })
    }

    const jobs = await prisma.$queryRawUnsafe<JobRecord[]>(
      `SELECT * FROM jobs WHERE submitted_by = $1 AND priority = $2 AND status = 'WAITING' ORDER BY created_at ASC LIMIT $3 OFFSET $4`,
      req.user.userId,
      priority,
      limit,
      (page - 1) * limit
    )

    const countResult = await prisma.$queryRawUnsafe<{ count: bigint }[]>(
      `SELECT COUNT(*) as count FROM jobs WHERE submitted_by = $1 AND priority = $2 AND status = 'WAITING'`,
      req.user.userId,
      priority
    )
    const total = Number(countResult[0]?.count || 0)
    const totalPages = Math.ceil(total / limit)

    return res.status(200).json({
      success: true,
      data: {
        priority,
        total,
        page,
        limit,
        totalPages,
        jobs
      }
    })
  } catch (error) {
    console.error('Queue priority route error:', error)
    return res.status(500).json({
      success: false,
      error: 'Internal server error'
    })
  }
}

export function registerQueueRoutes(app: any) {
  app.get('/api/v1/queues/stats', authenticate, getQueueStatsHandler)
  app.get('/api/v1/queues/listing', authenticate, getQueueListingHandler)
  app.get('/api/v1/queues/:priority', authenticate, getQueuePriorityHandler)
  app.post('/api/v1/queues/recover', authenticate, async (req: Request, res: Response) => {
    try {
      const result = await recoverStalledJobs()
      res.status(200).json({ success: true, data: result })
    } catch (error) {
      console.error('Queue recover route error:', error)
      res.status(500).json({ success: false, error: 'Failed to recover stalled jobs' })
    }
  })
  app.post('/api/v1/queues/reconcile', authenticate, async (req: Request, res: Response) => {
    try {
      const result = await reconcileRedisPostgres()
      res.status(200).json({ success: true, data: result })
    } catch (error) {
      console.error('Queue reconcile route error:', error)
      res.status(500).json({ success: false, error: 'Failed to reconcile queues' })
    }
  })
  app.post('/api/v1/queues/jobs/:id/retry', authenticate, async (req: Request, res: Response) => {
    try {
      const rows = await prisma.$queryRaw<Array<{
        id: string
        type: string
        priority: JobPriority
        payload: unknown
        submittedBy: string
      }>>`
        SELECT id, type, priority, payload, submitted_by AS "submittedBy"
        FROM jobs
        WHERE id = ${req.params.id} AND submitted_by = ${req.user!.userId} AND status = 'FAILED'
      `
      if (!rows[0]) return res.status(404).json({ success: false, error: 'Failed job not found or unauthorized' })
      const row = rows[0]
      const payload = typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload
      await prisma.$executeRaw`
        UPDATE jobs SET status = 'WAITING', current_attempt = 0, error_message = NULL,
          completed_at = NULL
        WHERE id = ${row.id} AND submitted_by = ${req.user!.userId} AND status = 'FAILED'
      `
      await enqueueJob({
        id: row.id,
        type: row.type,
        priority: row.priority,
        payload: payload && typeof payload === 'object' ? payload as Record<string, unknown> : {},
        submittedBy: row.submittedBy,
      })
      res.status(202).json({ success: true, data: { id: row.id, status: 'WAITING' } })
    } catch (error) {
      console.error('Job retry route error:', error)
      res.status(500).json({ success: false, error: 'Failed to retry job' })
    }
  })
  app.post('/api/v1/queues/jobs/:id/cancel', authenticate, async (req: Request, res: Response) => {
    try {
      const result = await prisma.$executeRaw`
        UPDATE jobs SET status = 'CANCELLED', completed_at = NOW()
        WHERE id = ${req.params.id} AND submitted_by = ${req.user!.userId}
          AND status IN ('WAITING', 'DELAYED', 'ACTIVE')
      `
      if (Number(result) === 0) return res.status(404).json({ success: false, error: 'Eligible job not found or unauthorized' })
      await removeFromQueue(String(req.params.id))
      res.status(200).json({ success: true, data: { id: req.params.id, status: 'CANCELLED' } })
    } catch (error) {
      console.error('Job cancel route error:', error)
      res.status(500).json({ success: false, error: 'Failed to cancel job' })
    }
  })
}