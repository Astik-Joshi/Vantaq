import { prisma } from '../lib/prisma'
export const { $executeRaw, $queryRaw } = prisma
import Prisma from '@prisma/client'
import { JobInput, JobInputSchema, JobPriority, JobStatus, JobRecord, JobSubmission, QueueListing } from './jobTypes'

// Import Job model for type-safe operations
type Job = {
  id: string
  type: string
  priority: JobPriority
  status: JobStatus
  currentAttempt: number
  maxAttempts: number
  idempotencyKey: string | null
  errorMessage: string | null
  result: Record<string, unknown> | null
  completedAt: Date | null
  createdAt: Date
  submittedBy: string
}

/**
 * Job repository - PostgreSQL-backed job storage
 * PostgreSQL serves as the durable source of truth for jobs
 */
class JobRepository {
  async create(jobData: Omit<JobRecord, 'id' | 'createdAt' | 'completedAt'> & { id: string }): Promise<JobRecord> {
    const now = new Date()
    const job: JobRecord = {
      id: jobData.id,
      type: jobData.type,
      priority: jobData.priority,
      payload: jobData.payload,
      status: JobStatus.WAITING,
      currentAttempt: 0,
      maxAttempts: 5,
      idempotencyKey: jobData.idempotencyKey ?? null,
      errorMessage: null,
      result: null,
      createdAt: now,
      submittedBy: jobData.submittedBy,
      completedAt: null,
    }

    // Store in PostgreSQL via Prisma raw SQL
    await prisma.$executeRaw`
      INSERT INTO jobs (
        id, type, priority, payload, status, current_attempt, max_attempts,
        idempotency_key, error_message, result, created_at, submitted_by, completed_at
      ) VALUES (
        ${job.id}, ${job.type}, ${job.priority}, ${JSON.stringify(job.payload)}, ${job.status},
        ${job.currentAttempt}, ${job.maxAttempts}, ${job.idempotencyKey}, ${job.errorMessage},
        ${JSON.stringify(job.result)}, ${job.createdAt}, ${job.submittedBy}, ${job.completedAt}
      )
    `

    return job
  }

  async findById(id: string): Promise<JobRecord | null> {
    const rows = await prisma.$queryRaw<JobRecord[]>`
      SELECT * FROM jobs WHERE id = ${id}
    `

    if (rows.length === 0) return null
    return rows[0]
  }

  async findWaiting(limit = 50, offset = 0): Promise<{ jobs: JobRecord[], total: number }> {
    // Count total waiting jobs
    const countResult = await prisma.$queryRaw<{ count: string }[]>`
      SELECT COUNT(*) as count FROM jobs WHERE status = 'WAITING'
    `
    const total = countResult.length > 0 ? parseInt(countResult[0].count) : 0

    // Fetch waiting jobs with pagination
    const rows = await prisma.$queryRaw<JobRecord[]>`
      SELECT * FROM jobs
      WHERE status = 'WAITING'
      ORDER BY priority DESC, created_at ASC
      LIMIT ${limit} OFFSET ${offset}
    `

    return { jobs: rows, total }
  }

  async findByStatus(
    status: JobStatus,
    limit = 50,
    offset = 0,
    priority?: JobPriority,
    submittedBy?: string,
  ): Promise<{ jobs: JobRecord[], total: number }> {
    if (submittedBy && priority) {
      const countResult = await prisma.$queryRaw<{ count: bigint }[]>`
        SELECT COUNT(*) AS count FROM jobs
        WHERE status = ${status} AND priority = ${priority} AND submitted_by = ${submittedBy}
      `
      const rows = await prisma.$queryRaw<JobRecord[]>`
        SELECT * FROM jobs
        WHERE status = ${status} AND priority = ${priority} AND submitted_by = ${submittedBy}
        ORDER BY created_at ASC LIMIT ${limit} OFFSET ${offset}
      `
      return { jobs: rows, total: Number(countResult[0]?.count ?? 0) }
    }

    if (submittedBy) {
      const countResult = await prisma.$queryRaw<{ count: bigint }[]>`
        SELECT COUNT(*) AS count FROM jobs
        WHERE status = ${status} AND submitted_by = ${submittedBy}
      `
      const rows = await prisma.$queryRaw<JobRecord[]>`
        SELECT * FROM jobs
        WHERE status = ${status} AND submitted_by = ${submittedBy}
        ORDER BY priority DESC, created_at ASC LIMIT ${limit} OFFSET ${offset}
      `
      return { jobs: rows, total: Number(countResult[0]?.count ?? 0) }
    }

    if (priority) {
      // With priority filter - convert priority enum to string for SQL
      const priorityStr = priority.toString()
      const countResult = await prisma.$queryRaw<{ count: number }[]>`
        SELECT COUNT(*) as count FROM jobs WHERE status = ${status} AND priority = ${priorityStr}
      `
      const total = countResult.length > 0 ? countResult[0].count : 0

      const rows = await prisma.$queryRaw<JobRecord[]>`
        SELECT * FROM jobs
        WHERE status = ${status} AND priority = ${priorityStr}
        ORDER BY created_at ASC
        LIMIT ${limit} OFFSET ${offset}
      `

      return { jobs: rows, total }
    }

    // Without priority filter
    const countResult = await prisma.$queryRaw<{ count: number }[]>`
      SELECT COUNT(*) as count FROM jobs WHERE status = ${status}
    `
    const total = countResult.length > 0 ? countResult[0].count : 0

    const rows = await prisma.$queryRaw<JobRecord[]>`
      SELECT * FROM jobs
      WHERE status = ${status}
      ORDER BY priority DESC, created_at ASC
      LIMIT ${limit} OFFSET ${offset}
    `

    return { jobs: rows, total }
  }

  async updateStatus(id: string, status: JobStatus, attempt?: number, errorMessage?: string, result?: Record<string, unknown>): Promise<JobRecord | null> {
    // Build update object dynamically
    const updateData: Record<string, unknown> = {}

    updateData.status = status

    if (attempt !== undefined) {
      updateData.currentAttempt = attempt
    }
    if (errorMessage !== undefined) {
      updateData.errorMessage = errorMessage
    }
    if (result !== undefined) {
      updateData.result = result
    }
    if (status === JobStatus.COMPLETED || status === JobStatus.FAILED) {
      updateData.completedAt = new Date()
    }

    try {
      const updated = await prisma.job.update({
        where: { id },
        data: updateData
      })
      return updated as unknown as JobRecord
    } catch (error) {
      console.error('updateStatus error:', error)
      return null
    }
  }

  async exists(id: string): Promise<boolean> {
    const rows = await prisma.$queryRaw<{ count: string }[]>`
      SELECT COUNT(*) as count FROM jobs WHERE id = ${id}
    `
    return rows.length > 0 && parseInt(rows[0].count) > 0
  }

  async checkIdempotency(key: string | null): Promise<JobRecord | null> {
    if (!key) return null
    const rows = await prisma.$queryRaw<JobRecord[]>`
      SELECT * FROM jobs WHERE idempotency_key = ${key} AND status = 'COMPLETED'
    `
    if (rows.length === 0) return null
    return rows?.[0] ?? null
  }
}

export const jobRepository = new JobRepository()