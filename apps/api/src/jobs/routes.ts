import { z } from 'zod'
import { submitJobHandler, listJobsHandler, getJobHandler } from './submitJob'
import { authenticate } from '../middleware/authMiddleware'
import { getDeadLetter, listDeadLetters, replayDeadLetter } from './deadLetter'

/**
 * Job API routes
 *
 * All endpoints require authentication (userId from JWT)
 *
 * POST /api/v1/jobs/submit - Submit a new job
 * GET /api/v1/jobs/queue/listing - List jobs in the queue with pagination
 * GET /api/v1/jobs/:id - Get job details by ID
 */

export function registerJobRoutes(app: any) {
  // POST /api/v1/jobs/submit - Submit a new job
  app.post('/api/v1/jobs/submit', authenticate, async (req: any, res: any) => {
    try {
      const user = (req as any).user
      const userId = user?.userId || 'system'

      // Check authentication
      if (!user) {
        return res.status(401).json({
          success: false,
          error: 'Authentication required'
        })
      }

      const request = new Request('http://localhost/api/v1/jobs/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(req.body ?? {}),
      })
      const result = await submitJobHandler(request, userId)

      if (!result.success) {
        return res.status(400).json(result)
      }

      return res.status(result.job?.queueScheduled === false ? 202 : 201).json(result)
    } catch (error) {
      console.error('Job submit route error:', error)
      return res.status(500).json({
        success: false,
        error: 'Internal server error'
      })
    }
  })

  // GET /api/v1/jobs/queue/listing - List jobs in the queue
  app.get('/api/v1/jobs/queue/listing', authenticate, async (req: any, res: any) => {
    try {
      const user = (req as any).user
      const userId = user?.userId || 'system'

      if (!user) {
        return res.status(401).json({
          success: false,
          error: 'Authentication required'
        })
      }

      const { searchParams } = new URL(req.originalUrl, 'http://localhost')
      const result = await listJobsHandler(req, userId, { searchParams })

      if (!result.success) {
        return res.status(500).json(result)
      }

      return res.status(200).json(result)
    } catch (error) {
      console.error('Job listing route error:', error)
      return res.status(500).json({
        success: false,
        error: 'Internal server error'
      })
    }
  })

  app.get('/api/v1/jobs/dead-letters', authenticate, async (req: any, res: any) => {
    try {
      const page = Number.parseInt(String(req.query.page ?? '1'), 10)
      const limit = Number.parseInt(String(req.query.limit ?? '20'), 10)
      if (!Number.isInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1 || limit > 100) {
        return res.status(400).json({ success: false, error: 'Invalid pagination parameters' })
      }
      const rows = await listDeadLetters(req.user.userId, limit, (page - 1) * limit)
      return res.status(200).json({ success: true, data: rows, page, limit })
    } catch (error) {
      console.error('Dead-letter listing route error:', error)
      return res.status(500).json({ success: false, error: 'Internal server error' })
    }
  })

  app.get('/api/v1/jobs/dead-letters/:id', authenticate, async (req: any, res: any) => {
    try {
      const deadLetter = await getDeadLetter(req.user.userId, req.params.id)
      if (!deadLetter) return res.status(404).json({ success: false, error: 'Dead letter not found' })
      return res.status(200).json({ success: true, data: deadLetter })
    } catch (error) {
      console.error('Dead-letter detail route error:', error)
      return res.status(500).json({ success: false, error: 'Internal server error' })
    }
  })

  app.post('/api/v1/jobs/dead-letters/:id/replay', authenticate, async (req: any, res: any) => {
    const body = z.object({
      requestKey: z.string().min(8).max(128).regex(/^[A-Za-z0-9._:-]+$/),
    }).safeParse(req.body)
    if (!body.success) {
      return res.status(400).json({ success: false, error: 'A valid replay requestKey is required' })
    }
    try {
      const result = await replayDeadLetter(req.user.userId, req.params.id, body.data.requestKey)
      if (result.kind === 'not-found') {
        return res.status(404).json({ success: false, error: 'Dead letter not found' })
      }
      if (result.kind === 'conflict') {
        return res.status(409).json({ success: false, error: 'Dead letter is not replayable with this request key' })
      }
      return res.status(202).json({
        success: true,
        data: { jobId: result.jobId, duplicateRequest: result.duplicateRequest },
      })
    } catch (error) {
      console.error('Dead-letter replay route error:', error)
      return res.status(500).json({ success: false, error: 'Internal server error' })
    }
  })

  // GET /api/v1/jobs/:id - Get job details
  app.get('/api/v1/jobs/:id', authenticate, async (req: any, res: any) => {
    try {
      const user = (req as any).user
      const userId = user?.userId || 'system'

      if (!user) {
        return res.status(401).json({
          success: false,
          error: 'Authentication required'
        })
      }

      const result = await getJobHandler(req, userId, { params: { id: req.params.id } })

      if (!result.success) {
        return res.status(404).json(result)
      }

      return res.status(200).json(result)
    } catch (error) {
      console.error('Job detail route error:', error)
      return res.status(500).json({
        success: false,
        error: 'Internal server error'
      })
    }
  })
}