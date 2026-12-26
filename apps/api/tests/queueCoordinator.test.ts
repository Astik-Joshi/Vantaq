import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  claimNextJob,
  releaseJob,
  completeJobRedis,
  failJobRedis,
  getQueueStats,
  recoverStalledJobs,
  reconcileRedisPostgres,
  enqueueJob,
  QueueStats,
} from '../src/jobs/queueCoordinator'
import { JobPriority, JobStatus } from '../src/jobs/jobTypes'

// Helper function to determine if database is available
function isDbAvailable(): boolean {
  return !!process.env.DROPBOX_ACCESS_TOKEN // Using existing env var check
}

// Helper function to determine if Redis is available for tests
function isRedisAvailable(): boolean {
  // Redis is available when REDIS_URL is set or when we have a redis client in global
  return !!process.env.REDIS_URL || !!(globalThis as any).redis
}

// Mock Prisma client
vi.mock('../src/jobs/queueCoordinator', async (importOriginal) => {
  const original = await importOriginal()

  return {
    ...original,
    PrismaClient: vi.fn().mockImplementation(() => ({
      $executeRaw: vi.fn().mockResolvedValue({ count: 0 }),
      $queryRaw: vi.fn().mockResolvedValue([]),
    })),
  }
})

// Mock Redis client
const mockRedis = {
  zRange: vi.fn(),
  zCard: vi.fn(),
  zAdd: vi.fn(),
  zRem: vi.fn(),
  hGetAll: vi.fn(),
  hSet: vi.fn(),
  hDel: vi.fn(),
  del: vi.fn(),
  hkeys: vi.fn(),
  hgetall: vi.fn(),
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

describe('queueCoordinator - with Redis available', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setupRedisMock(true)
  })

  afterEach(() => {
    setupRedisMock(false)
    delete (globalThis as Record<string, unknown>).prisma
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  describe('claimNextJob', () => {
    it('returns null jobId when no waiting jobs exist', async () => {
      mockRedis.zRange.mockResolvedValue([])

      const result = await claimNextJob()

      expect(result.jobId).toBeNull()
      expect(result.stats).toBeDefined()
    })

    it('claims job from CRITICAL priority when jobs exist there', async () => {
      const mockJob = 'job-123'
      const mockDetailData = {
        currentWorkerId: '',
        generation: '0',
        leaseExpiresAt: String(Date.now() + 60000),
        createdAt: String(Date.now() - 1000),
        priority: JobPriority.CRITICAL,
      }

      mockRedis.zRange.mockResolvedValue([mockJob])
      mockRedis.hGetAll.mockResolvedValue(mockDetailData)
      mockRedis.zRem.mockResolvedValue(1)
      mockRedis.hDel.mockResolvedValue(1)
      mockRedis.del.mockResolvedValue(1)
      mockRedis.hSet.mockResolvedValue(1)
      ;(globalThis as any).prisma = {
        $queryRaw: vi.fn().mockResolvedValue([{ generation: 1 }]),
        $executeRaw: vi.fn().mockResolvedValue(1),
      }

      const result = await claimNextJob()

      expect(result.jobId).toBe(mockJob)
    })

    it('claims job from specific priority when filter provided', async () => {
      const mockJob = 'job-456'
      const mockDetailData = {
        currentWorkerId: '',
        generation: '0',
        leaseExpiresAt: String(Date.now() + 60000),
      }

      mockRedis.zRange.mockResolvedValue([mockJob])
      mockRedis.hGetAll.mockResolvedValue(mockDetailData)
      mockRedis.zRem.mockResolvedValue(1)
      mockRedis.hDel.mockResolvedValue(1)
      mockRedis.del.mockResolvedValue(1)
      mockRedis.hSet.mockResolvedValue(1)
      ;(globalThis as any).prisma = {
        $queryRaw: vi.fn().mockResolvedValue([{ generation: 1 }]),
        $executeRaw: vi.fn().mockResolvedValue(1),
      }

      const result = await claimNextJob(JobPriority.HIGH)

      expect(result.jobId).toBe(mockJob)
    })

    it('skips job already claimed by another worker', async () => {
      const mockJob = 'job-789'
      const mockDetailData = {
        currentWorkerId: 'other-worker-123',
        generation: '0',
      }

      mockRedis.zRange.mockResolvedValue([mockJob])
      mockRedis.hGetAll.mockResolvedValue(mockDetailData)

      const result = await claimNextJob()

      expect(result.jobId).toBeNull()
    })

    it('releases expired lease and returns null', async () => {
      const mockJob = 'job-expired'
      const expiredLease = String(Date.now() - 10000) // Expired 10 seconds ago
      const mockDetailData = {
        currentWorkerId: '',
        generation: '0',
        leaseExpiresAt: expiredLease,
        createdAt: String(Date.now() - 1000),
      }

      mockRedis.zRange.mockResolvedValue([mockJob])
      mockRedis.hGetAll.mockResolvedValue(mockDetailData)
      mockRedis.zAdd.mockResolvedValue(1)
      mockRedis.hDel.mockResolvedValue(1)
      mockRedis.del.mockResolvedValue(1)
      ;(globalThis as any).prisma = {
        $executeRaw: vi.fn().mockResolvedValue({ count: 1 }),
      }

      const result = await claimNextJob()

      expect(result.jobId).toBeNull()
    })

    it('checks all priorities in order when no filter provided', async () => {
      // First priority returns empty, second has job
      mockRedis.zRange
        .mockResolvedValueOnce([]) // CRITICAL empty
        .mockResolvedValueOnce(['job-high']) // HIGH has job
      mockRedis.hGetAll.mockResolvedValue({
        currentWorkerId: '',
        generation: '0',
        leaseExpiresAt: String(Date.now() + 60000),
      })
      mockRedis.zRem.mockResolvedValue(1)
      mockRedis.hDel.mockResolvedValue(1)
      mockRedis.del.mockResolvedValue(1)
      mockRedis.hSet.mockResolvedValue(1)
      ;(globalThis as any).prisma = {
        $executeRaw: vi.fn().mockResolvedValue({ count: 1 }),
      }

      const result = await claimNextJob()

      expect(mockRedis.zRange).toHaveBeenCalledTimes(2) // CRITICAL and HIGH
      expect(result.jobId).toBeDefined()
    })
  })

  describe('releaseJob', () => {
    it('returns false when Redis unavailable', async () => {
      setupRedisMock(false)

      const result = await releaseJob('job-123')

      expect(result).toBe(false)
    })

    it('returns false when worker does not own the lease', async () => {
      mockRedis.hGetAll.mockResolvedValue({
        currentWorkerId: 'different-worker',
        priority: JobPriority.NORMAL,
        createdAt: String(Date.now() - 1000),
      })

      const result = await releaseJob('job-123')

      expect(result).toBe(false)
    })

    it('releases job back to waiting state', async () => {
      vi.spyOn(Date, 'now').mockReturnValue(12345)
      const mockDetailData = {
        currentWorkerId: `${process.pid}-12345`,
        priority: JobPriority.HIGH,
        createdAt: String(Date.now() - 1000),
        type: 'test-job',
        payload: '{}',
        idempotencyKey: 'key-123',
      }

      mockRedis.hGetAll.mockResolvedValue(mockDetailData)
      mockRedis.zAdd.mockResolvedValue(1)
      mockRedis.hSet.mockResolvedValue(1)
      mockRedis.del.mockResolvedValue(1)
      ;(globalThis as any).prisma = {
        $executeRaw: vi.fn().mockResolvedValue({ count: 1 }),
      }

      const result = await releaseJob('job-123')

      expect(result).toBe(true)
    })
  })

  describe('completeJobRedis', () => {
    it('returns false when Redis unavailable', async () => {
      setupRedisMock(false)

      const result = await completeJobRedis('job-123', { result: 'success' })

      expect(result).toBe(false)
    })

    it('rejects completion with non-zero generation (stale worker)', async () => {
      mockRedis.hGetAll.mockResolvedValue({
        generation: '1',
        priority: JobPriority.NORMAL,
      })

      const result = await completeJobRedis('job-123', { result: 'success' })

      expect(result).toBe(false)
    })

    it('rejects legacy generation-zero completion without a valid lease owner', async () => {
      mockRedis.hGetAll.mockResolvedValue({
        generation: '0',
        priority: JobPriority.NORMAL,
      })
      mockRedis.zRem.mockResolvedValue(1)
      mockRedis.hDel.mockResolvedValue(1)
      ;(globalThis as any).prisma = {
        $queryRaw: vi.fn().mockResolvedValue([{ id: 'job-123' }]),
      }

      const result = await completeJobRedis('job-123', { result: 'success' })

      expect(result).toBe(false)
    })

    it('returns false when job already completed', async () => {
      mockRedis.hGetAll.mockResolvedValue({
        generation: '0',
        priority: JobPriority.NORMAL,
      })
      mockRedis.zRem.mockResolvedValue(1)
      mockRedis.hDel.mockResolvedValue(1)
      ;(globalThis as any).prisma = {
        $queryRaw: vi.fn().mockResolvedValue([]), // No rows updated
      }

      const result = await completeJobRedis('job-123', { result: 'success' })

      expect(result).toBe(false)
    })
  })

  describe('failJobRedis', () => {
    it('returns false when Redis unavailable', async () => {
      setupRedisMock(false)

      const result = await failJobRedis('job-123', 'Something went wrong')

      expect(result).toBe(false)
    })

    it('marks job as failed permanently when max attempts exceeded', async () => {
      mockRedis.hGetAll.mockResolvedValue({
        currentWorkerId: 'worker-1',
        generation: '4',
        currentAttempt: '2',
        maxAttempts: '3',
        priority: JobPriority.NORMAL,
      })
      mockRedis.del.mockResolvedValue(1)
      mockRedis.zRem.mockResolvedValue(1)
      ;(globalThis as any).prisma = {
        $queryRaw: vi.fn().mockResolvedValue([{ current_attempt: 3, max_attempts: 3 }]),
        $executeRaw: vi.fn().mockResolvedValue(1),
      }

      const result = await failJobRedis('job-123', 'Error message', 'worker-1', 4)

      expect(result).toBe(true)
    })

    it('keeps job in system when retry limit not exceeded', async () => {
      mockRedis.hGetAll.mockResolvedValue({
        currentWorkerId: 'worker-1',
        generation: '4',
        currentAttempt: '1',
        maxAttempts: '3',
        priority: JobPriority.NORMAL,
        createdAt: String(Date.now() - 1000),
      })
      mockRedis.zRem.mockResolvedValue(1)
      mockRedis.zAdd.mockResolvedValue(1)
      mockRedis.hSet.mockResolvedValue(1)
      mockRedis.hDel.mockResolvedValue(1)
      ;(globalThis as any).prisma = {
        $queryRaw: vi.fn().mockResolvedValue([{ current_attempt: 1, max_attempts: 3 }]),
        $executeRaw: vi.fn().mockResolvedValue(1),
      }

      const result = await failJobRedis('job-123', 'Error message', 'worker-1', 4)

      expect(result).toBe(true)
    })
  })

  describe('getQueueStats', () => {
    it('returns queue statistics from database and Redis', async () => {
      const mockDbJobs = [
        { status: 'WAITING', count: 10 },
        { status: 'ACTIVE', count: 2 },
        { status: 'COMPLETED', count: 50 },
        { status: 'FAILED', count: 3 },
      ]

      mockRedis.zCard.mockResolvedValue(5)
      ;(globalThis as any).prisma = {
        $queryRaw: vi.fn().mockResolvedValue(mockDbJobs),
      }

      const stats = await getQueueStats()

      expect(stats.waiting).toBe(5) // From Redis
      expect(stats.active).toBe(2)
      expect(stats.completed).toBe(50)
      expect(stats.failed).toBe(3)
      expect(stats.cancelled).toBe(0)
    })

    it('returns zero stats when database query fails', async () => {
      ;(globalThis as any).prisma = {
        $queryRaw: vi.fn().mockRejectedValue(new Error('DB error')),
      }

      const stats = await getQueueStats()

      expect(stats).toEqual({
        waiting: 0,
        active: 0,
        completed: 0,
        failed: 0,
        cancelled: 0,
      })
    })
  })

  describe('recoverStalledJobs', () => {
    it('returns zero stats when Redis unavailable', async () => {
      setupRedisMock(false)

      const result = await recoverStalledJobs()

      expect(result.recovered).toBe(0)
      expect(result.stats).toEqual({
        waiting: 0,
        active: 0,
        completed: 0,
        failed: 0,
        cancelled: 0,
      })
    })

    it('recovers jobs with expired leases', async () => {
      const now = Date.now()
      const expiredLease = String(now - 100000) // Expired 100 seconds ago

      mockRedis.hkeys.mockResolvedValue(['job_queue:details:job-123'])
      mockRedis.hGetAll.mockResolvedValue({
        status: 'ACTIVE',
        leaseExpiresAt: expiredLease,
        priority: JobPriority.NORMAL,
        createdAt: String(now - 10000),
      })
      ;(globalThis as any).prisma = {
        $queryRaw: vi.fn().mockResolvedValue([{ id: 'job-123' }]),
      }
      mockRedis.zAdd.mockResolvedValue(1)
      mockRedis.hDel.mockResolvedValue(1)
      mockRedis.del.mockResolvedValue(1)

      const result = await recoverStalledJobs()

      expect(result.recovered).toBe(1)
    })

    it('skips jobs with valid leases', async () => {
      ;(globalThis as any).prisma = {
        $queryRaw: vi.fn()
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([]),
        $executeRaw: vi.fn().mockResolvedValue(0),
      }

      const result = await recoverStalledJobs()

      expect(result.recovered).toBe(0)
    })
  })

  describe('reconcileRedisPostgres', () => {
    it('reconciles orphaned ACTIVE jobs', async () => {
      mockRedis.hGetAll.mockResolvedValue(null) // No Redis detail
      ;(globalThis as any).prisma = {
        $queryRaw: vi.fn()
          .mockResolvedValueOnce([{ id: 'job-orphan', status: 'ACTIVE' }]) // ACTIVE jobs
          .mockResolvedValueOnce([{ id: 'job-orphan', priority: JobPriority.NORMAL, createdAt: new Date() }]),
      }
      mockRedis.zAdd.mockResolvedValue(1)

      const result = await reconcileRedisPostgres()

      expect(result.reconciled).toBe(1)
    })

    it('returns zero stats when Redis unavailable', async () => {
      setupRedisMock(false)

      const result = await reconcileRedisPostgres()

      expect(result.reconciled).toBe(0)
    })
  })

  describe('enqueueJob', () => {
    it('returns false when Redis unavailable', async () => {
      setupRedisMock(false)
      const executeRaw = vi.fn().mockResolvedValue(1)
      ;(globalThis as any).prisma = { $executeRaw: executeRaw }

      const result = await enqueueJob({
        id: 'job-123',
        type: 'test-job',
        priority: JobPriority.NORMAL,
        payload: { foo: 'bar' },
        submittedBy: 'user-123',
      })

      expect(result).toBe(false)
      expect(executeRaw).toHaveBeenCalledOnce()
    })

    it('enqueues job to Redis and PostgreSQL', async () => {
      mockRedis.hSet.mockResolvedValue(1)
      mockRedis.zAdd.mockResolvedValue(1)
      ;(globalThis as any).prisma = {
        $executeRaw: vi.fn().mockResolvedValue({ count: 1 }),
      }

      const result = await enqueueJob({
        id: 'job-123',
        type: 'test-job',
        priority: JobPriority.HIGH,
        payload: { data: 'test' },
        submittedBy: 'user-456',
      })

      expect(result).toBe(true)
      expect(mockRedis.hSet).toHaveBeenCalled()
      expect(mockRedis.zAdd).toHaveBeenCalled()
    })

    it('stores idempotency key when provided', async () => {
      mockRedis.hSet.mockResolvedValue(1)
      mockRedis.zAdd.mockResolvedValue(1)
      ;(globalThis as any).prisma = {
        $executeRaw: vi.fn().mockResolvedValue({ count: 1 }),
      }

      const result = await enqueueJob({
        id: 'job-789',
        type: 'unique-job',
        priority: JobPriority.CRITICAL,
        payload: {},
        idempotencyKey: 'idempotent-key-123',
        submittedBy: 'user-789',
      })

      expect(result).toBe(true)
    })
  })
})

describe('queueCoordinator - with Redis unavailable', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setupRedisMock(false)
  })

  afterEach(() => {
    setupRedisMock(false)
    delete (globalThis as Record<string, unknown>).prisma
    vi.clearAllMocks()
  })

  describe('claimNextJob', () => {
    it('returns null when Redis is not available', async () => {
      const result = await claimNextJob()

      expect(result.jobId).toBeNull()
      expect(result.stats).toEqual({
        waiting: 0,
        active: 0,
        completed: 0,
        failed: 0,
        cancelled: 0,
      })
    })

    it('handles priority filter gracefully when Redis unavailable', async () => {
      const result = await claimNextJob(JobPriority.CRITICAL)

      expect(result.jobId).toBeNull()
    })
  })

  describe('releaseJob', () => {
    it('returns false when Redis unavailable', async () => {
      const result = await releaseJob('job-123')

      expect(result).toBe(false)
    })
  })

  describe('completeJobRedis', () => {
    it('returns false when Redis unavailable', async () => {
      const result = await completeJobRedis('job-123', { result: 'success' })

      expect(result).toBe(false)
    })
  })

  describe('failJobRedis', () => {
    it('returns false when Redis unavailable', async () => {
      const result = await failJobRedis('job-123', 'Error')

      expect(result).toBe(false)
    })
  })

  describe('recoverStalledJobs', () => {
    it('returns zero recovered jobs when Redis unavailable', async () => {
      const result = await recoverStalledJobs()

      expect(result.recovered).toBe(0)
    })
  })

  describe('reconcileRedisPostgres', () => {
    it('returns zero reconciled jobs when Redis unavailable', async () => {
      const result = await reconcileRedisPostgres()

      expect(result.reconciled).toBe(0)
    })
  })

  describe('enqueueJob', () => {
    it('returns false when Redis unavailable', async () => {
      const executeRaw = vi.fn().mockResolvedValue(1)
      ;(globalThis as any).prisma = { $executeRaw: executeRaw }

      const result = await enqueueJob({
        id: 'job-123',
        type: 'test-job',
        priority: JobPriority.NORMAL,
        payload: {},
        submittedBy: 'user-123',
      })

      expect(result).toBe(false)
      expect(executeRaw).toHaveBeenCalledOnce()
    })
  })
})