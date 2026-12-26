import { z } from 'zod'

/**
 * Job priority levels
 */
export const JobPriority = {
  CRITICAL: 'CRITICAL' as const,
  HIGH: 'HIGH' as const,
  NORMAL: 'NORMAL' as const,
  LOW: 'LOW' as const,
} as const

export type JobPriority = typeof JobPriority[keyof typeof JobPriority]

/**
 * Job statuses
 */
export const JobStatus = {
  WAITING: 'WAITING' as const,
  DELAYED: 'DELAYED' as const,
  ACTIVE: 'ACTIVE' as const,
  COMPLETED: 'COMPLETED' as const,
  FAILED: 'FAILED' as const,
  CANCELLED: 'CANCELLED' as const,
} as const

export type JobStatus = typeof JobStatus[keyof typeof JobStatus]

/**
 * Job input schema - base validation for job creation
 */
export const JobInputSchema = z.object({
  id: z.string().uuid(),
  type: z.string(),
  priority: z.enum([JobPriority.CRITICAL, JobPriority.HIGH, JobPriority.NORMAL, JobPriority.LOW]),
  payload: z.record(z.string(), z.unknown()),
  idempotencyKey: z.string().optional(),
  createdAt: z.date().optional(),
  submittedBy: z.string().uuid(),
})

export type JobInput = z.infer<typeof JobInputSchema>

/**
 * Job record stored in PostgreSQL (durable truth)
 */
export interface JobRecord {
  id: string
  type: string
  priority: JobPriority
  payload: Record<string, unknown>
  status: JobStatus
  currentAttempt: number
  maxAttempts: number
  idempotencyKey?: string | null
  errorMessage?: string | null
  result?: Record<string, unknown> | null
  completedAt?: Date | null
  createdAt: Date
  submittedBy: string
  /** Lease timestamp for worker claiming - when the lease expires and the job should be released */
  leaseExpiresAt?: Date | null
}

/**
 * Job submission request
 */
export const JobSubmissionSchema = z.object({
  type: z.string(),
  priority: z.enum([JobPriority.CRITICAL, JobPriority.HIGH, JobPriority.NORMAL, JobPriority.LOW]).default(JobPriority.NORMAL),
  payload: z.record(z.string(), z.unknown()),
  idempotencyKey: z.string().optional(),
})

export type JobSubmission = z.infer<typeof JobSubmissionSchema>

/**
 * Queue listing response
 */
export interface QueueListing {
  total: number
  page: number
  limit: number
  totalPages: number
  jobs: JobRecord[]
}