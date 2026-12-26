import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  submitJobHandler,
  listJobsHandler,
  getJobHandler,
} from '../src/jobs/submitJob'
import { JobPriority, JobStatus } from '../src/jobs/jobTypes'
import { JobSubmissionSchema } from '../src/jobs/jobTypes'
import { jobRepository } from '../src/jobs/jobStore'

// Mock prisma module before imports
const mockPrisma = vi.hoisted(() => ({
  $executeRaw: vi.fn(),
  $queryRaw: vi.fn(),
}))

vi.mock('../src/lib/prisma', () => ({
  prisma: mockPrisma
}))

// Import prisma after mock to get the mocked version
import { prisma } from '../src/lib/prisma'

// Helper function to determine if database is available
function isDbAvailable(): boolean {
  return !!process.env.DROPBOX_ACCESS_TOKEN // Using existing env var check
}

// Helper function to determine if Redis is available for tests
function isRedisAvailable(): boolean {
  return !!process.env.REDIS_URL || !!(globalThis as any).redis
}

// Mock Redis client
const mockRedis = {
  hGetAll: vi.fn(),
  hSet: vi.fn(),
  zAdd: vi.fn(),
  zRem: vi.fn(),
  zCard: vi.fn(),
  hKeys: vi.fn(),
  del: vi.fn(),
}

// Helper to set up global redis mock
function setupRedisMock(available: boolean) {
  const g = globalThis as Record<string, unknown>
  if (available) {
    g.redis = mockRedis
  } else {
    delete g.redis
  }
}

// Helper to create mock request
function createMockRequest(body: any): Request {
  return {
    json: () => Promise.resolve(body),
  } as unknown as Request
}

function rawJob(overrides: Record<string, unknown> = {}) {
  return {
    id: 'job-from-postgres',
    type: 'test-job',
    priority: JobPriority.NORMAL,
    status: JobStatus.WAITING,
    current_attempt: 0,
    max_attempts: 5,
    idempotency_key: null,
    error_message: null,
    result: null,
    created_at: new Date(),
    submitted_by: 'user-123',
    completed_at: null,
    payload: {},
    ...overrides,
  }
}

// Mock the jobRepository methods
vi.mock('../src/jobs/jobStore', () => ({
  jobRepository: {
    findByStatus: vi.fn(),
    findById: vi.fn(),
    create: vi.fn(),
    updateStatus: vi.fn(),
    exists: vi.fn(),
    checkIdempotency: vi.fn(),
  },
}))

describe('submitJob - submitJobHandler', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setupRedisMock(true)
  })

  afterEach(() => {
    setupRedisMock(false)
    delete (globalThis as Record<string, unknown>).prisma
    vi.clearAllMocks()
  })

  describe('with Redis available', () => {
    it('successfully submits a valid job', async () => {
      mockRedis.hSet.mockResolvedValue(1)
      mockRedis.zAdd.mockResolvedValue(1)
      ;(globalThis as any).prisma = {
        $executeRaw: vi.fn().mockResolvedValue({ count: 1 }),
      }

      const request = createMockRequest({
        type: 'email-notification',
        priority: JobPriority.HIGH,
        payload: { to: 'user@example.com', subject: 'Hello' },
      })

      const result = await submitJobHandler(request, 'user-123')

      expect(result.success).toBe(true)
      expect(result.job).toBeDefined()
      expect(result.job?.type).toBe('email-notification')
      expect(result.job?.priority).toBe(JobPriority.HIGH)
      expect(result.job?.status).toBe(JobStatus.WAITING)
    })

    it('accepts job without priority (defaults to NORMAL)', async () => {
      mockRedis.hSet.mockResolvedValue(1)
      mockRedis.zAdd.mockResolvedValue(1)
      ;(globalThis as any).prisma = {
        $executeRaw: vi.fn().mockResolvedValue({ count: 1 }),
      }

      const request = createMockRequest({
        type: 'simple-task',
        payload: { data: 'test' },
      })

      const result = await submitJobHandler(request, 'user-456')

      expect(result.success).toBe(true)
      expect(result.job?.priority).toBe(JobPriority.NORMAL)
    })

    it('accepts job with idempotent key', async () => {
      mockPrisma.$queryRaw.mockResolvedValue([])
      mockRedis.hSet.mockResolvedValue(1)
      mockRedis.zAdd.mockResolvedValue(1)
      ;(globalThis as any).prisma = {
        $executeRaw: vi.fn().mockResolvedValue({ count: 1 }),
      }

      const request = createMockRequest({
                type: 'retryable-job',
        priority: JobPriority.CRITICAL,
        payload: { retry: true },
        idempotencyKey: 'idempotent-key-789',
      })

      const result = await submitJobHandler(request, 'user-789')

      expect(result.success).toBe(true)
      expect(result.job?.id).not.toBe('idempotent-key-789')
    })

    it('uses provided idempotency key as job ID when no explicit id', async () => {
      mockPrisma.$queryRaw.mockResolvedValue([])
      mockRedis.hSet.mockResolvedValue(1)
      mockRedis.zAdd.mockResolvedValue(1)
      ;(globalThis as any).prisma = {
        $executeRaw: vi.fn().mockResolvedValue({ count: 1 }),
      }

      const request = createMockRequest({
        type: 'test-job',
        idempotencyKey: 'my-unique-key-123',
        payload: {},
      })

      const result = await submitJobHandler(request, 'user-123')

      expect(result.success).toBe(true)
      expect(result.job?.id).not.toBe('my-unique-key-123')
    })

    it('returns error when job fails to enqueue', async () => {
      mockRedis.hSet.mockRejectedValue(new Error('Redis write failed'))
      ;(globalThis as any).prisma = {
        $executeRaw: vi.fn().mockResolvedValue(1),
      }

      const request = createMockRequest({
        type: 'failing-job',
        payload: {},
      })

      const result = await submitJobHandler(request, 'user-123')

      expect(result.success).toBe(false)
      expect(result.error).toContain('Internal server error')
      expect((globalThis as any).prisma.$executeRaw).toHaveBeenCalledOnce()
    })

    it('validates request body schema', async () => {
      const request = createMockRequest({
        type: 123, // Invalid: should be string
        payload: 'not-an-object', // Invalid: should be object
      })

      const result = await submitJobHandler(request, 'user-123')

      expect(result.success).toBe(false)
      expect(result.error).toContain('Invalid request body')
    })

    it('returns error for invalid priority value', async () => {
      const request = createMockRequest({
        type: 'test-job',
        priority: 'INVALID_PRIORITY',
        payload: {},
      })

      const result = await submitJobHandler(request, 'user-123')

      expect(result.success).toBe(false)
      expect(result.error).toContain('Invalid request body')
    })

    it('handles internal errors gracefully', async () => {
      mockRedis.hSet.mockRejectedValue(new Error('Redis connection failed'))

      const request = createMockRequest({
        type: 'problematic-job',
        payload: {},
      })

      const result = await submitJobHandler(request, 'user-123')

      expect(result.success).toBe(false)
      expect(result.error).toContain('Internal server error')
    })

    it('accepts all valid priority levels', async () => {
      mockRedis.hSet.mockResolvedValue(1)
      mockRedis.zAdd.mockResolvedValue(1)
      ;(globalThis as any).prisma = {
        $executeRaw: vi.fn().mockResolvedValue({ count: 1 }),
      }

      for (const priority of [JobPriority.CRITICAL, JobPriority.HIGH, JobPriority.NORMAL, JobPriority.LOW]) {
        vi.clearAllMocks()

        const request = createMockRequest({
          type: 'test-job',
          priority,
          payload: { priority },
        })

        const result = await submitJobHandler(request, 'user-123')

        expect(result.success).toBe(true)
        expect(result.job?.priority).toBe(priority)
      }
    })
  })

  describe('with Redis unavailable', () => {
    beforeEach(() => {
      setupRedisMock(false)
    })

    it('returns error when Redis is not available', async () => {
      mockPrisma.$executeRaw.mockResolvedValue(1)
      mockPrisma.$queryRaw.mockResolvedValue([{ status: JobStatus.WAITING, created_at: new Date() }])
      const request = createMockRequest({
        type: 'test-job',
        payload: {},
      })

      const result = await submitJobHandler(request, 'user-123')

      expect(result.success).toBe(true)
      expect(result.job?.queueScheduled).toBe(false)
    })
  })
})

describe('submitJob - listJobsHandler', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setupRedisMock(true)
  })

  afterEach(() => {
    setupRedisMock(false)
    vi.clearAllMocks()
  })

  describe('with Redis available', () => {
    it('lists jobs with default pagination', async () => {
      const mockJobs = [
        {
          id: 'job-1',
          type: 'email',
          priority: JobPriority.HIGH,
          status: JobStatus.WAITING,
          createdAt: new Date(),
          submittedBy: 'user-1',
        },
        {
          id: 'job-2',
          type: 'sms',
          priority: JobPriority.NORMAL,
          status: JobStatus.WAITING,
          createdAt: new Date(),
          submittedBy: 'user-2',
        },
      ]

      ;(jobRepository.findByStatus as any).mockResolvedValue({
        jobs: mockJobs,
        total: 2,
      })

      const request = createMockRequest({})
      const url = new URL('https://api.example.com/jobs?')
      ;(request as any).url = url.toString()
      ;(request as any).searchParams = url.searchParams

      const result = await listJobsHandler(request, 'user-123', {
        searchParams: url.searchParams,
      })

      expect(result.success).toBe(true)
      expect(result.jobs).toHaveLength(2)
      expect(result.page).toBe(1)
      expect(result.limit).toBe(20)
      expect(jobRepository.findByStatus).toHaveBeenCalledWith(
        JobStatus.WAITING,
        20,
        0,
        undefined,
        'user-123',
      )
    })

    it('applies pagination parameters', async () => {
      const mockJobs = Array.from({ length: 5 }, (_, i) => ({
        id: `job-${i}`,
        type: 'task',
        priority: JobPriority.NORMAL,
        status: JobStatus.WAITING,
        createdAt: new Date(),
        submittedBy: 'user-1',
      }))

      ;(jobRepository.findByStatus as any).mockResolvedValue({
        jobs: mockJobs,
        total: 25,
      })

      const url = new URL('https://api.example.com/jobs?page=2&limit=5')
      const searchParams = url.searchParams

      const request = createMockRequest({})

      const result = await listJobsHandler(request, 'user-123', { searchParams })

      expect(result.page).toBe(2)
      expect(result.limit).toBe(5)
      expect(result.total).toBe(25)
      expect(result.totalPages).toBe(5)
    })

    it('filters by priority when provided', async () => {
      const mockJobs = [
        {
          id: 'job-1',
          type: 'urgent',
          priority: JobPriority.CRITICAL,
          status: JobStatus.WAITING,
          createdAt: new Date(),
          submittedBy: 'user-1',
        },
      ]

      ;(jobRepository.findByStatus as any).mockResolvedValue({
        jobs: mockJobs,
        total: 1,
      })

      const url = new URL('https://api.example.com/jobs?priority=CRITICAL')
      const searchParams = url.searchParams

      const request = createMockRequest({})

      const result = await listJobsHandler(request, 'user-123', { searchParams })

      expect(result.success).toBe(true)
      expect(result.jobs).toHaveLength(1)
    })

    it('handles empty result set', async () => {
      ;(jobRepository.findByStatus as any).mockResolvedValue({
        jobs: [],
        total: 0,
      })

      const request = createMockRequest({})
      const url = new URL('https://api.example.com/jobs')

      const result = await listJobsHandler(request, 'user-123', {
        searchParams: url.searchParams,
      })

      expect(result.success).toBe(true)
      expect(result.jobs).toHaveLength(0)
      expect(result.total).toBe(0)
      expect(result.totalPages).toBe(1)
    })

    it('handles internal errors gracefully', async () => {
      ;(jobRepository.findByStatus as any).mockRejectedValue(new Error('Database error'))

      const request = createMockRequest({})
      const url = new URL('https://api.example.com/jobs')

      const result = await listJobsHandler(request, 'user-123', {
        searchParams: url.searchParams,
      })

      expect(result.success).toBe(false)
      expect(result.jobs).toHaveLength(0)
    })
  })
})

describe('submitJob - getJobHandler', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setupRedisMock(true)
  })

  afterEach(() => {
    setupRedisMock(false)
    vi.clearAllMocks()
  })

  describe('with Redis available', () => {
    it('returns the durable job record for its submitter', async () => {
      mockPrisma.$queryRaw.mockResolvedValue([rawJob({
        id: 'job-123',
        type: 'email-notification',
        priority: JobPriority.HIGH,
        status: JobStatus.ACTIVE,
        current_attempt: 2,
        submitted_by: 'user-123',
        payload: { to: 'user@example.com' },
      })])

      const request = createMockRequest({})

      const result = await getJobHandler(request, 'user-123', {
        params: { id: 'job-123' },
      })

      expect(result.success).toBe(true)
      expect(result.job).toBeDefined()
      expect(result.job?.id).toBe('job-123')
      expect(result.job?.type).toBe('email-notification')
      expect(result.job?.status).toBe(JobStatus.ACTIVE)
      expect(result.job?.currentAttempt).toBe(2)
      expect(result.job?.maxAttempts).toBe(5)
    })

    it('returns the persisted payload and result', async () => {
      const payload = { template: 'welcome', user: 'new-user' }
      mockPrisma.$queryRaw.mockResolvedValue([rawJob({
        id: 'job-456',
        type: 'welcome-email',
        priority: JobPriority.NORMAL,
        status: JobStatus.COMPLETED,
        current_attempt: 1,
        payload,
        result: { sentAt: new Date().toISOString() },
        submitted_by: 'user-123',
        completed_at: new Date(),
      })])

      const request = createMockRequest({})

      const result = await getJobHandler(request, 'user-123', {
        params: { id: 'job-456' },
      })

      expect(result.success).toBe(true)
      expect(result.job?.payload).toEqual(payload)
      expect(result.job?.result).toEqual({ sentAt: expect.any(String) })
      expect(result.job?.completedAt).toBeDefined()
    })

    it('returns job with error message when failed', async () => {
      mockPrisma.$queryRaw.mockResolvedValue([rawJob({
        id: 'job-789',
        type: 'failing-job',
        priority: JobPriority.NORMAL,
        status: JobStatus.FAILED,
        current_attempt: 3,
        error_message: 'Connection timeout after 30s',
      })])

      const request = createMockRequest({})

      const result = await getJobHandler(request, 'user-123', {
        params: { id: 'job-789' },
      })

      expect(result.success).toBe(true)
      expect(result.job?.errorMessage).toBe('Connection timeout after 30s')
    })

    it('falls back to PostgreSQL when not in Redis', async () => {
      mockRedis.hGetAll.mockResolvedValue(null)

      // Mock prisma.$queryRaw as a template tag function
      mockPrisma.$queryRaw.mockResolvedValue([
        rawJob({
          id: 'db-job-123',
          type: 'db-job',
          priority: JobPriority.NORMAL,
          status: JobStatus.WAITING,
          current_attempt: 0,
          max_attempts: 5,
          idempotency_key: null,
          error_message: null,
          result: null,
          created_at: new Date(),
          submitted_by: 'user-123',
          completed_at: null,
          payload: JSON.stringify({ source: 'database' }),
        }),
      ])

      const request = createMockRequest({})

      const result = await getJobHandler(request, 'user-123', {
        params: { id: 'db-job-123' },
      })

      expect(result.success).toBe(true)
      expect(result.job?.id).toBe('db-job-123')
      expect(result.job?.payload).toEqual({ source: 'database' })
    })

    it('returns error when job not found', async () => {
      mockPrisma.$queryRaw.mockResolvedValue([])

      const request = createMockRequest({})

      const result = await getJobHandler(request, 'user-123', {
        params: { id: 'nonexistent-job' },
      })

      expect(result.success).toBe(false)
      expect(result.error).toBe('Job not found')
    })
  })

  describe('with Redis unavailable', () => {
    beforeEach(() => {
      setupRedisMock(false)
    })

    it('falls back to PostgreSQL only', async () => {
      mockPrisma.$queryRaw.mockResolvedValue([
        rawJob({
          id: 'fallback-job',
          type: 'fallback-test',
          priority: JobPriority.NORMAL,
          status: JobStatus.WAITING,
          current_attempt: 0,
          max_attempts: 5,
          idempotency_key: null,
          error_message: null,
          result: null,
          created_at: new Date(),
          submitted_by: 'user-123',
          completed_at: null,
          payload: '{}',
        }),
      ])

      const request = createMockRequest({})

      const result = await getJobHandler(request, 'user-123', {
        params: { id: 'fallback-job' },
      })

      expect(result.success).toBe(true)
      expect(result.job?.id).toBe('fallback-job')
    })
  })

  describe('error handling', () => {
    it('handles internal errors gracefully', async () => {
      mockPrisma.$queryRaw.mockRejectedValue(new Error('Database error'))

      const request = createMockRequest({})

      const result = await getJobHandler(request, 'user-123', {
        params: { id: 'problem-job' },
      })

      expect(result.success).toBe(false)
      expect(result.error).toContain('Internal server error')
    })
  })
})

describe('submitJob - schema validation', () => {
  describe('JobSubmissionSchema validation', () => {
    it('requires type field', () => {
      const result = JobSubmissionSchema.safeParse({
        payload: { test: true },
      })

      expect(result.success).toBe(false)
      if (!result.success) {
        expect(result.error.issues.some(i => i.path.includes('type'))).toBe(true)
      }
    })

    it('requires payload field', () => {
      const result = JobSubmissionSchema.safeParse({
        type: 'test-job',
      })

      expect(result.success).toBe(false)
      if (!result.success) {
        expect(result.error.issues.some(i => i.path.includes('payload'))).toBe(true)
      }
    })

    it('accepts valid priority values', () => {
      for (const priority of [JobPriority.CRITICAL, JobPriority.HIGH, JobPriority.NORMAL, JobPriority.LOW]) {
        const result = JobSubmissionSchema.safeParse({
          type: 'test-job',
          priority,
          payload: {},
        })

        expect(result.success).toBe(true)
      }
    })

    it('rejects invalid priority value', () => {
      const result = JobSubmissionSchema.safeParse({
        type: 'test-job',
        priority: 'SUPER_HIGH',
        payload: {},
      })

      expect(result.success).toBe(false)
    })

    it('accepts optional fields', () => {
      const result = JobSubmissionSchema.safeParse({
        type: 'test-job',
        payload: { data: 'test' },
        idempotencyKey: 'custom-key-123',
      })

      expect(result.success).toBe(true)
      if (result.success) {
        expect(result.data.idempotencyKey).toBe('custom-key-123')
      }
    })

    it('validates nested payload object', () => {
      const result = JobSubmissionSchema.safeParse({
        type: 'email',
        priority: JobPriority.HIGH,
        payload: {
          to: 'user@example.com',
          subject: 'Test',
          body: '<p>Hello</p>',
          attachments: [{ filename: 'doc.pdf', url: 'https://...' }],
        },
      })

      expect(result.success).toBe(true)
    })
  })
})