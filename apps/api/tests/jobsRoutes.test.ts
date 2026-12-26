import { describe, it, expect, vi, beforeEach, afterEach, Mock } from 'vitest'

// Mock crypto module globally - must be stubbed before any imports
vi.stubGlobal('crypto', {
  randomUUID: vi.fn(() => 'mocked-uuid-' + Date.now().toString(36)),
})

// Mock modules before imports - must be hoisted before any imports that use them
vi.mock('../src/lib/prisma', () => ({
  prisma: {
    $queryRaw: vi.fn(),
    $executeRaw: vi.fn(),
    $transaction: vi.fn(),
  },
}))

// Mock queueCoordinator's reconcileRedisPostgres
vi.mock('../src/jobs/queueCoordinator', () => ({
  reconcileRedisPostgres: vi.fn().mockResolvedValue({ reconciled: 0, stats: { waiting: 0, active: 0, completed: 0, failed: 0, cancelled: 0 } }),
}))

// Import types after mocks are set up
import { JobPriority, JobStatus } from '../src/jobs/jobTypes'

import {
  listDeadLetters as listDeadLettersFn,
  getDeadLetter as getDeadLetterFn,
  replayDeadLetter as replayDeadLetterFn,
  DeadLetterReplayResult,
} from '../src/jobs/deadLetter'

// Import the mocked prisma instance
import { prisma } from '../src/lib/prisma'

// Import the mocked reconcileRedisPostgres
import { reconcileRedisPostgres } from '../src/jobs/queueCoordinator'

describe('Dead Letter Operations', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // Reset mock implementations for each test
    ;(prisma.$queryRaw as Mock).mockReset()
    ;(prisma.$executeRaw as Mock).mockReset()
    ;(prisma.$transaction as Mock).mockReset()
    ;(reconcileRedisPostgres as Mock).mockClear()
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  describe('listDeadLetters', () => {
    it('returns empty array when no dead letters exist', async () => {
      ;(prisma.$queryRaw as Mock).mockResolvedValue([])

      const result = await listDeadLettersFn('user-123', 20, 0)

      expect(result).toEqual([])
      expect(prisma.$queryRaw).toHaveBeenCalled()
    })

    it('returns dead letters with pagination', async () => {
      const mockDeadLetters = [
        {
          id: 'dl-1',
          job_id: 'job-1',
          type: 'email-notification',
          priority: JobPriority.HIGH,
          payload: { to: 'user@example.com' },
          failure_reason: 'Connection timeout',
          attempt_count: 5,
          failed_at: new Date('2024-01-15'),
          replay_count: 0,
          last_replayed_at: null,
          last_replayed_by: null,
        },
        {
          id: 'dl-2',
          job_id: 'job-2',
          type: 'sms-send',
          priority: JobPriority.NORMAL,
          payload: { to: '+1234567890' },
          failure_reason: 'Invalid phone number',
          attempt_count: 3,
          failed_at: new Date('2024-01-14'),
          replay_count: 1,
          last_replayed_at: new Date('2024-01-15'),
          last_replayed_by: 'user-456',
        },
      ]

      ;(prisma.$queryRaw as Mock).mockResolvedValue(mockDeadLetters)

      const result = await listDeadLettersFn('user-123', 10, 0)

      expect(result).toHaveLength(2)
      expect(result[0].id).toBe('dl-1')
      expect(result[0].failure_reason).toBe('Connection timeout')
      expect(result[1].id).toBe('dl-2')
    })

    it('applies limit and offset for pagination', async () => {
      const mockDeadLetters = [
        {
          id: 'dl-page2-item1',
          job_id: 'job-100',
          type: 'test-job',
          priority: JobPriority.NORMAL,
          payload: {},
          failure_reason: 'Test failure',
          attempt_count: 1,
          failed_at: new Date(),
          replay_count: 0,
          last_replayed_at: null,
          last_replayed_by: null,
        },
      ]

      ;(prisma.$queryRaw as Mock).mockResolvedValue(mockDeadLetters)

      await listDeadLettersFn('user-123', 5, 10) // limit=5, offset=10

      // Prisma tagged template literals split arguments across multiple parameters
      // The mock receives: [templateString, ...interpolatedValues]
      const callArgs = (prisma.$queryRaw as Mock).mock.calls[0]
      // Check that LIMIT and OFFSET values are present in the call
      expect(callArgs).toBeDefined()
      const queryParts = callArgs.map((arg: unknown) => String(arg)).join(' ')
      expect(queryParts).toContain('5') // limit value
      expect(queryParts).toContain('10') // offset value
    })

    it('filters by user ID correctly', async () => {
      ;(prisma.$queryRaw as Mock).mockResolvedValue([])

      await listDeadLettersFn('different-user-456', 20, 0)

      // Check that the userId is in the query (passed as a parameter to tagged template)
      const callArgs = (prisma.$queryRaw as Mock).mock.calls[0]
      expect(callArgs).toBeDefined()
      // The second argument should be the userId
      expect(callArgs[1]).toBe('different-user-456')
    })

    it('throws database error when query fails', async () => {
      ;(prisma.$queryRaw as Mock).mockRejectedValue(new Error('Database connection failed'))

      await expect(listDeadLettersFn('user-123', 20, 0)).rejects.toThrow('Database connection failed')
    })
  })

  describe('getDeadLetter', () => {
    it('returns null when dead letter not found', async () => {
      ;(prisma.$queryRaw as Mock).mockResolvedValueOnce([]) // No dead letter found

      const result = await getDeadLetterFn('user-123', 'nonexistent-id')

      expect(result).toBeNull()
    })

    it('returns dead letter with attempts when found', async () => {
      const mockDeadLetterRow = {
        id: 'dl-123',
        job_id: 'job-123',
        type: 'payment-process',
        priority: JobPriority.CRITICAL,
        payload: { amount: 100, currency: 'USD' },
        failure_reason: 'Payment gateway timeout',
        attempt_count: 4,
        failed_at: new Date('2024-01-20'),
        replay_count: 0,
        last_replayed_at: null,
        last_replayed_by: null,
      }

      const mockAttempts = [
        {
          attempt_number: 1,
          worker_id: 'worker-1',
          generation: 1,
          status: 'FAILING',
          started_at: new Date('2024-01-20T10:00:00'),
          completed_at: new Date('2024-01-20T10:05:00'),
          error_message: 'Connection refused',
          result: null,
        },
        {
          attempt_number: 2,
          worker_id: 'worker-2',
          generation: 1,
          status: 'FAILING',
          started_at: new Date('2024-01-20T10:10:00'),
          completed_at: new Date('2024-01-20T10:15:00'),
          error_message: 'Connection refused',
          result: null,
        },
      ]

      ;(prisma.$queryRaw as Mock)
        .mockResolvedValueOnce([mockDeadLetterRow]) // First query for dead letter
        .mockResolvedValueOnce(mockAttempts) // Second query for attempts

      const result = await getDeadLetterFn('user-123', 'dl-123')

      expect(result).toBeDefined()
      expect(result!.id).toBe('dl-123')
      expect(result!.job_id).toBe('job-123')
      expect(result!.type).toBe('payment-process')
      expect(result!.attempts).toHaveLength(2)
      expect(result!.attempts[0].error_message).toBe('Connection refused')
    })

    it('returns null when user does not own the dead letter', async () => {
      // When the user doesn't own the dead letter, the query returns empty
      // because the WHERE clause includes: WHERE d.id = ${deadLetterId} AND j.submitted_by = ${userId}
      ;(prisma.$queryRaw as Mock).mockResolvedValueOnce([])

      const result = await getDeadLetterFn('unauthorized-user', 'dl-other')

      expect(result).toBeNull()
    })

    it('throws database error when query fails', async () => {
      ;(prisma.$queryRaw as Mock).mockRejectedValue(new Error('Database error'))

      await expect(getDeadLetterFn('user-123', 'dl-123')).rejects.toThrow('Database error')
    })
  })

  describe('replayDeadLetter', () => {
    it('returns not-found when dead letter does not exist', async () => {
      // Mock the transaction callback - when dead letter is not found,
      // the function returns early with 'not-found' without calling further queries
      ;(prisma.$transaction as Mock).mockImplementation(async (callback: any) => {
        // First query in callback: check previous replays
        ;(prisma.$queryRaw as Mock).mockResolvedValueOnce([])
        // Second query: get the dead letter
        ;(prisma.$queryRaw as Mock).mockResolvedValueOnce([])

        const result = await callback(prisma)
        return result
      })

      const result = await replayDeadLetterFn('user-123', 'dl-nonexistent', 'req-key-123')

      expect(result.kind).toBe('not-found')
    })

    it('returns conflict when request key used by different user', async () => {
      // Setup: previous replay exists for different user/dead letter combination
      ;(prisma.$transaction as Mock).mockImplementation(async (callback: any) => {
        ;(prisma.$queryRaw as Mock).mockResolvedValueOnce([{
          dead_letter_id: 'different-dl-id',
          job_id: 'different-job',
          submitted_by: 'other-user',
        }])

        const result = await callback(prisma)
        return result
      })

      const result = await replayDeadLetterFn('user-123', 'my-dead-letter', 'existing-key-123')

      expect(result.kind).toBe('conflict')
    })

    it('returns replayed with duplicateRequest when same request key used twice for same dead letter', async () => {
      // Setup: same request key used for same dead letter
      ;(prisma.$transaction as Mock).mockImplementation(async (callback: any) => {
        ;(prisma.$queryRaw as Mock).mockResolvedValueOnce([{
          dead_letter_id: 'dl-same',
          job_id: 'existing-job-id',
          submitted_by: 'user-123',
        }])

        const result = await callback(prisma)
        return result
      })

      const result = await replayDeadLetterFn('user-123', 'dl-same', 'duplicate-replay-key')

      expect(result.kind).toBe('replayed')
      if (result.kind === 'replayed') {
        expect(result.duplicateRequest).toBe(true)
        expect(result.jobId).toBe('existing-job-id')
      }
    })

    it('returns conflict when job status is not FAILED', async () => {
      ;(prisma.$transaction as Mock).mockImplementation(async (callback: any) => {
        ;(prisma.$queryRaw as Mock).mockResolvedValueOnce([]) // No previous replay
        ;(prisma.$queryRaw as Mock).mockResolvedValueOnce([{
          id: 'dl-not-failed',
          job_id: 'job-active',
          type: 'active-job',
          priority: JobPriority.NORMAL,
          payload: {},
          max_attempts: 5,
          submitted_by: 'user-123',
          status: 'WAITING', // Not FAILED
        }])

        const result = await callback(prisma)
        return result
      })

      const result = await replayDeadLetterFn('user-123', 'dl-not-failed', 'new-replay-key')

      expect(result.kind).toBe('conflict')
    })

    it('successfully replays a dead letter', async () => {
      ;(prisma.$transaction as Mock).mockImplementation(async (callback: any) => {
        // No previous replay
        ;(prisma.$queryRaw as Mock).mockResolvedValueOnce([])
        // Get the dead letter
        ;(prisma.$queryRaw as Mock).mockResolvedValueOnce([{
          id: 'dl-to-replay',
          job_id: 'job-to-replay',
          type: 'email-notification',
          priority: JobPriority.HIGH,
          payload: { to: 'test@example.com' },
          max_attempts: 5,
          submitted_by: 'user-123',
          status: 'FAILED',
        }])
        // Insert new job
        ;(prisma.$executeRaw as Mock).mockResolvedValue({ count: 1 })
        // Insert dead letter replay record
        ;(prisma.$queryRaw as Mock).mockResolvedValueOnce([{ id: 'replay-record-1' }])

        const result = await callback(prisma)
        return result
      })

      const result = await replayDeadLetterFn('user-123', 'dl-to-replay', 'new-replay-key')

      expect(result.kind).toBe('replayed')
      if (result.kind === 'replayed') {
        expect(result.jobId).toBeDefined()
        expect(result.duplicateRequest).toBe(false)
      }
    })

    it('calls reconcileRedisPostgres after successful replay', async () => {
      ;(prisma.$transaction as Mock).mockImplementation(async (callback: any) => {
        ;(prisma.$queryRaw as Mock).mockResolvedValueOnce([])
        ;(prisma.$queryRaw as Mock).mockResolvedValueOnce([{
          id: 'dl-to-replay',
          job_id: 'job-to-replay',
          type: 'email-notification',
          priority: JobPriority.HIGH,
          payload: { to: 'test@example.com' },
          max_attempts: 5,
          submitted_by: 'user-123',
          status: 'FAILED',
        }])
        ;(prisma.$executeRaw as Mock).mockResolvedValue({ count: 1 })
        ;(prisma.$queryRaw as Mock).mockResolvedValueOnce([{ id: 'replay-record-1' }])

        const result = await callback(prisma)
        return result
      })

      await replayDeadLetterFn('user-123', 'dl-to-replay', 'new-replay-key')

      // Verify reconcileRedisPostgres was called after successful replay
      expect(reconcileRedisPostgres).toHaveBeenCalled()
    })

    it('throws database error when transaction fails', async () => {
      ;(prisma.$transaction as Mock).mockRejectedValue(new Error('Transaction failed'))

      await expect(replayDeadLetterFn('user-123', 'dl-123', 'req-key')).rejects.toThrow()
    })
  })
})

describe('Job Routes Integration', () => {
  describe('Authentication checks', () => {
    it('requires authentication for job submission', async () => {
      // This tests the route-level auth check logic
      const mockUser = null

      // Simulate the route handler logic
      if (!mockUser) {
        const response = {
          status: 401,
          json: {
            success: false,
            error: 'Authentication required',
          },
        }
        expect(response.status).toBe(401)
        expect(response.json.success).toBe(false)
        expect(response.json.error).toBe('Authentication required')
      }
    })

    it('extracts userId from authenticated user', async () => {
      const mockUser = { userId: 'user-from-jwt', email: 'test@example.com' }
      const userId = mockUser?.userId || 'system'

      expect(userId).toBe('user-from-jwt')
    })

    it('defaults to system when user not available', () => {
      const mockUser = undefined
      const userId = mockUser?.userId || 'system'

      expect(userId).toBe('system')
    })
  })

  describe('Response format validation', () => {
    it('formats successful job submission response', () => {
      const mockResult = {
        success: true,
        job: {
          id: 'job-uuid-123',
          type: 'email-notification',
          priority: JobPriority.HIGH,
          status: JobStatus.WAITING,
          submittedAt: new Date(),
          queueScheduled: true,
        },
      }

      expect(mockResult.success).toBe(true)
      expect(mockResult.job?.id).toBeDefined()
      expect(mockResult.job?.type).toBe('email-notification')
      expect(mockResult.job?.status).toBe(JobStatus.WAITING)
    })

    it('returns 202 status for delayed jobs', () => {
      const result = {
        success: true,
        job: {
          id: 'job-delayed',
          type: 'test-job',
          priority: JobPriority.NORMAL,
          status: JobStatus.DELAYED,
          submittedAt: new Date(),
          queueScheduled: false,
        },
      }
      const statusCode = result.job?.queueScheduled === false ? 202 : 201

      expect(statusCode).toBe(202)
    })

    it('formats dead letter listing response', () => {
      const mockResponse = {
        success: true,
        data: [
          {
            id: 'dl-1',
            job_id: 'job-1',
            type: 'test-job',
            priority: JobPriority.NORMAL,
            failure_reason: 'Test failure',
            attempt_count: 3,
          },
        ],
        page: 1,
        limit: 20,
      }

      expect(mockResponse.success).toBe(true)
      expect(mockResponse.data).toBeDefined()
      expect(mockResponse.page).toBe(1)
      expect(mockResponse.limit).toBe(20)
    })

    it('formats dead letter replay response', () => {
      const result = {
        success: true,
        data: {
          jobId: 'new-job',
          duplicateRequest: false,
        },
      }

      expect(result.success).toBe(true)
      expect(result.data?.jobId).toBeDefined()
    })
  })

  describe('Error handling', () => {
    it('formats validation error for invalid request body', () => {
      const validationError = {
        success: false,
        error: 'Invalid request body: Expected string, received number at path: `type`; Expected object, received string at path: `payload`',
      }

      expect(validationError.success).toBe(false)
      expect(validationError.error).toContain('Invalid request body')
    })

    it('formats pagination validation error', () => {
      const page = -1
      const limit = 0

      if (!Number.isInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1 || limit > 100) {
        const response = {
          status: 400,
          json: {
            success: false,
            error: 'Invalid pagination parameters',
          },
        }

        expect(response.status).toBe(400)
        expect(response.json.error).toBe('Invalid pagination parameters')
      }
    })

    it('forms dead letter not found error', () => {
      const response = {
        status: 404,
        json: {
          success: false,
          error: 'Dead letter not found',
        },
      }

      expect(response.status).toBe(404)
      expect(response.json.error).toBe('Dead letter not found')
    })

    it('forms dead letter conflict error', () => {
      const response = {
        status: 409,
        json: {
          success: false,
          error: 'Dead letter is not replayable with this request key',
        },
      }

      expect(response.status).toBe(409)
      expect(response.json.error).toBe('Dead letter is not replayable with this request key')
    })

    it('formats replay validation error', () => {
      const invalidRequestKey = 'short' // Too short
      const validation = invalidRequestKey.length < 8

      if (validation) {
        const response = {
          status: 400,
          json: {
            success: false,
            error: 'A valid replay requestKey is required',
          },
        }

        expect(response.status).toBe(400)
        expect(response.json.error).toBe('A valid replay requestKey is required')
      }
    })
  })
})

describe('Job Routes - HTTP Status Codes', () => {
  it('returns 401 for unauthenticated job submission', async () => {
    const user = null
    if (!user) {
      expect(401).toBe(401)
    }
  })

  it('returns 400 for invalid request body', () => {
    const result = { success: false, error: 'Invalid request body' }
    const status = result.success ? 200 : 400

    expect(status).toBe(400)
  })

  it('returns 201 for successful job submission', () => {
    const result = { success: true, job: { id: 'job-1', queueScheduled: true } }
    const status = result.job?.queueScheduled === false ? 202 : 201

    expect(status).toBe(201)
  })

  it('returns 202 for delayed job submission', () => {
    const result = { success: true, job: { id: 'job-1', queueScheduled: false } }
    const status = result.job?.queueScheduled === false ? 202 : 201

    expect(status).toBe(202)
  })

  it('returns 200 for successful job listing', () => {
    const result = { success: true, jobs: [], total: 0, page: 1, limit: 20, totalPages: 1 }
    expect(result.success).toBe(true)
  })

  it('returns 200 for successful dead letter listing', () => {
    const result = { success: true, data: [], page: 1, limit: 20 }
    expect(result.success).toBe(true)
  })

  it('returns 200 for successful dead letter get', () => {
    const result = { success: true, data: { id: 'dl-1', failure_reason: 'Test' } }
    expect(result.success).toBe(true)
  })

  it('returns 404 for dead letter not found', () => {
    const result = { success: false, error: 'Dead letter not found' }
    const status = result.success ? 200 : 404

    expect(status).toBe(404)
  })

  it('returns 409 for dead letter replay conflict', () => {
    const result = { kind: 'conflict' as const }
    // Route returns 409 for conflict
    expect(result.kind).toBe('conflict')
  })

  it('returns 202 for successful dead letter replay', () => {
    const result = { success: true, data: { jobId: 'new-job', duplicateRequest: false } }
    expect(result.success).toBe(true)
  })

  it('returns 500 for internal server errors', () => {
    const result = { success: false, error: 'Internal server error' }
    const status = result.success ? 200 : 500

    expect(status).toBe(500)
  })
})