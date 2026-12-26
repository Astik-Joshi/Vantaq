import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { JobPriority, JobStatus, JobSubmissionSchema, JobRecord } from './jobTypes'
import { enqueueJob } from './queueCoordinator'
import { prisma } from '../lib/prisma'
import { jobRepository } from './jobStore'
// Type for raw PostgreSQL query results (snake_case column names)
interface JobRecordRaw {
  id: string
  type: string
  priority: JobPriority
  status: JobStatus
  current_attempt: number
  max_attempts: number
  idempotency_key: string | null
  error_message: string | null
  result: unknown
  created_at: Date
  submitted_by: string
  completed_at: Date | null
  payload: unknown
  lease_expires_at?: Date | null
}

// Helper to convert raw DB result to JobRecord
function rawToJobRecord(raw: JobRecordRaw): JobRecord {
  const toJsonRecord = (value: unknown): Record<string, unknown> | null => {
    const parsed: unknown = typeof value === 'string' ? JSON.parse(value) : value
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    return parsed as Record<string, unknown>
  }
  return {
    id: raw.id,
    type: raw.type,
    priority: raw.priority,
    payload: toJsonRecord(raw.payload) ?? {},
    status: raw.status,
    currentAttempt: raw.current_attempt,
    maxAttempts: raw.max_attempts,
    idempotencyKey: raw.idempotency_key,
    errorMessage: raw.error_message,
    result: toJsonRecord(raw.result),
    createdAt: raw.created_at,
    submittedBy: raw.submitted_by,
    completedAt: raw.completed_at,
  }
}

/**
 * POST /api/v1/jobs/submit
 * Submit a new job to the queue
 *
 * Request body validated by JobSubmissionSchema:
 * - type: string (required)
 * - priority: 'CRITICAL' | 'HIGH' | 'NORMAL' | 'LOW' (default: NORMAL)
 * - payload: Record<string, unknown> (required)
 * - idempotencyKey?: string (optional)
 */
export async function submitJobHandler(
  request: Request,
  userId: string
): Promise<{
  success: boolean
  job?: {
    id: string
    type: string
    priority: JobPriority
    status: JobStatus
    submittedAt: Date
    queueScheduled?: boolean
  }
  error?: string
}> {
  try {
    // Parse and validate request body
    const body = await request.json()

    const result = JobSubmissionSchema.safeParse(body)

    if (!result.success) {
      const errorMessages = result.error.issues.map(e => e.message).join('; ')
      return {
        success: false,
        error: `Invalid request body: ${errorMessages}`
      }
    }

    const validatedData: z.infer<typeof JobSubmissionSchema> = result.data

    const idempotencyKey = validatedData.idempotencyKey ?? null
    const findExisting = async () => {
      if (!idempotencyKey) return null
      const existing = await prisma.$queryRaw<{ id: string; type: string; priority: JobPriority; status: JobStatus; created_at: Date }[]>`
        SELECT id, type, priority, status, created_at FROM jobs
        WHERE submitted_by = ${userId} AND idempotency_key = ${idempotencyKey}
      `
      return existing[0] ?? null
    }
    const existing = await findExisting()
    if (existing) {
      return {
        success: true,
        job: {
          id: existing.id,
          type: existing.type,
          priority: existing.priority,
          status: existing.status,
          submittedAt: existing.created_at,
        },
      }
    }

    const jobId = randomUUID()

    // Enqueue the job
    let enqueued: boolean
    try {
      enqueued = await enqueueJob({
        id: jobId,
        type: validatedData.type,
        priority: validatedData.priority as JobPriority,
        payload: validatedData.payload,
        idempotencyKey,
        submittedBy: userId,
      })
    } catch (error) {
      const raced = await findExisting()
      if (raced) {
        return {
          success: true,
          job: {
            id: raced.id,
            type: raced.type,
            priority: raced.priority,
            status: raced.status,
            submittedAt: raced.created_at,
          },
        }
      }
      throw error
    }

    if (!enqueued) {
      const durable = await prisma.$queryRaw<{ status: JobStatus; created_at: Date }[]>`
        SELECT status, created_at FROM jobs
        WHERE id = ${jobId} AND submitted_by = ${userId}
      `
      if (!durable[0]) {
        return { success: false, error: 'Failed to persist job in PostgreSQL' }
      }
      return {
        success: true,
        job: {
          id: jobId,
          type: validatedData.type,
          priority: validatedData.priority as JobPriority,
          status: durable[0].status,
          submittedAt: durable[0].created_at,
          queueScheduled: false,
        },
      }
    }

    return {
      success: true,
      job: {
        id: jobId,
        type: validatedData.type,
        priority: validatedData.priority as JobPriority,
        status: JobStatus.WAITING,
        submittedAt: new Date(),
        queueScheduled: true,
      }
    }
  } catch (error) {
    console.error('Submit job error:', error)
    return {
      success: false,
      error: 'Internal server error while submitting job'
    }
  }
}

/**
 * GET /api/v1/jobs/queue/listing
 * List jobs in the queue with pagination and optional priority filter
 */
export async function listJobsHandler(
  request: Request,
  userId: string,
  { searchParams }: { searchParams: URLSearchParams }
): Promise<{
  success: boolean
  jobs: Array<{
    id: string
    type: string
    priority: JobPriority
    status: JobStatus
    createdAt: Date
    submittedBy: string
  }>
  total: number
  page: number
  limit: number
  totalPages: number
}> {
  try {
    const page = parseInt(searchParams.get('page') || '1')
    const limit = parseInt(searchParams.get('limit') || '20')
    const priorityFilter = searchParams.get('priority') as JobPriority | null

    // Get jobs with optional priority filter using repository
    let jobs: any[]
    let total = 0

    const result = await jobRepository.findByStatus(
      JobStatus.WAITING,
      limit,
      (page - 1) * limit,
      priorityFilter || undefined,
      userId,
    )
    jobs = result.jobs
    total = result.total

    const formattedJobs = jobs.map((job: any) => ({
      id: job.id,
      type: job.type,
      priority: job.priority as JobPriority,
      status: job.status as JobStatus,
      createdAt: job.createdAt ? new Date(job.createdAt) : new Date(),
      submittedBy: job.submittedBy
    }))

    const totalPages = Math.ceil(total / limit) || 1

    return {
      success: true,
      jobs: formattedJobs,
      total,
      page,
      limit,
      totalPages
    }
  } catch (error) {
    console.error('List jobs error:', error)
    return {
      success: false,
      jobs: [],
      total: 0,
      page: 1,
      limit: 20,
      totalPages: 0
    }
  }
}

/**
 * GET /api/v1/jobs/:id
 * Get job details by ID
 */
export async function getJobHandler(
  request: Request,
  userId: string,
  { params }: { params: { id: string } }
): Promise<{
  success: boolean
  job?: {
    id: string
    type: string
    priority: JobPriority
    status: JobStatus
    currentAttempt: number
    maxAttempts: number
    payload?: Record<string, unknown>
    errorMessage?: string | null
    result?: Record<string, unknown> | null
    createdAt: Date
    submittedBy: string
    completedAt?: Date | null
  }
  error?: string
}> {
  try {
    // Fallback to PostgreSQL
    const result = await prisma.$queryRaw<JobRecordRaw[]> `
      SELECT * FROM jobs WHERE id = ${params.id} AND submitted_by = ${userId}
    `

    if (result.length === 0) {
      return {
        success: false,
        error: 'Job not found'
      }
    }

    const job = rawToJobRecord(result[0])

    return {
      success: true,
      job: {
        id: job.id,
        type: job.type,
        priority: job.priority as JobPriority || JobPriority.NORMAL,
        status: job.status as JobStatus || JobStatus.WAITING,
        currentAttempt: job.currentAttempt,
        maxAttempts: job.maxAttempts,
        payload: job.payload,
        errorMessage: job.errorMessage,
        result: job.result,
        createdAt: job.createdAt,
        submittedBy: job.submittedBy || '',
        completedAt: job.completedAt
      }
    }
  } catch (error) {
    console.error('Get job error:', error)
    return {
      success: false,
      error: 'Internal server error while fetching job'
    }
  }
}