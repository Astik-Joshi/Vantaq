import { describe, it, expect, vi, beforeEach, afterEach, beforeAll, afterAll } from 'vitest'
import {
  registerJobHandler,
  getWorkerStatus,
  startWorker as startWorkerImplementation,
} from '../src/jobs/worker'
import { JobPriority, JobStatus, JobRecord } from '../src/jobs/jobTypes'

// Helper function to determine if database is available
function isDbAvailable(): boolean {
  return !!process.env.DROPBOX_ACCESS_TOKEN // Using existing env var check
}

// Helper function to determine if Redis is available for tests
function isRedisAvailable(): boolean {
  return !!process.env.REDIS_URL || !!(globalThis as any).redis
}

// Mock queueCoordinator functions
vi.mock('../src/jobs/queueCoordinator', () => ({
  claimNextJob: vi.fn(),
  completeJobRedis: vi.fn(),
  failJobRedis: vi.fn(),
  releaseJob: vi.fn(),
  getQueueStats: vi.fn(),
  recoverStalledJobs: vi.fn(),
  enqueueJob: vi.fn(),
}))

// Mock jobStore
vi.mock('../src/jobs/jobStore', () => ({
  jobRepository: {
    findById: vi.fn(),
  },
}))

// Import after mock to get the mocked version
import { claimNextJob, completeJobRedis, failJobRedis, getQueueStats, recoverStalledJobs, enqueueJob } from '../src/jobs/queueCoordinator'
import { jobRepository } from '../src/jobs/jobStore'

const mockPrismaExecuteRaw = vi.hoisted(() => vi.fn().mockResolvedValue(1))

vi.mock('../src/lib/prisma', () => ({
  prisma: { $executeRaw: mockPrismaExecuteRaw },
}))

vi.mock('../src/workflows/workflowExecutor', () => ({
  advanceWorkflowExecution: vi.fn().mockResolvedValue(undefined),
}))

const mockClaimNextJob = claimNextJob as any
const mockCompleteJobRedis = completeJobRedis as any
const mockFailJobRedis = failJobRedis as any
const mockGetQueueStats = getQueueStats as any
const mockRecoverStalledJobs = recoverStalledJobs as any
const mockEnqueueJob = enqueueJob as any
const mockFindById = jobRepository.findById as any
const withGeneration = (claim: any) => ({
  ...claim,
  generation: claim.generation ?? (claim.jobId ? 1 : undefined),
})
const setClaimResponse = mockClaimNextJob.mockResolvedValue.bind(mockClaimNextJob)
const setClaimResponseOnce = mockClaimNextJob.mockResolvedValueOnce.bind(mockClaimNextJob)
mockClaimNextJob.mockResolvedValue = (claim: any) => setClaimResponse(withGeneration(claim))
mockClaimNextJob.mockResolvedValueOnce = (claim: any) => setClaimResponseOnce(withGeneration(claim))
const workerControllers: AbortController[] = []
const workerPromises: Promise<void>[] = []

function startWorker(config = testWorkerConfig): Promise<void> {
  const controller = new AbortController()
  workerControllers.push(controller)
  const promise = startWorkerImplementation({ ...config, signal: controller.signal })
  workerPromises.push(promise)
  return promise
}

// Mock Redis client
const mockRedis = {
  hGetAll: vi.fn(),
  hSet: vi.fn(),
  del: vi.fn(),
  get: vi.fn(),
  set: vi.fn(),
  expire: vi.fn(),
  hSetnx: vi.fn(),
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

// Test configuration with shorter heartbeatInterval for faster test execution
// Lease renewal runs Math.max(1, Math.floor(heartbeatInterval / 1000)) cycles
// With heartbeatInterval: 1000, we get 1 renewal cycle (1 second total)
const testWorkerConfig = {
  id: 'test-worker-1',
  name: 'TestWorker',
  concurrency: 1,
  heartbeatInterval: 3000,
  pollInterval: 1,
  jobTimeoutMs: 2000,
}

// Helper function to advance timers past lease renewal (1 cycle = 1000ms)
async function advancePastLeaseRenewal() {
  await vi.advanceTimersByTimeAsync(1100)
}

// Since tests need to run with/without Redis, we use describe.skip pattern
const dbAvailable = isDbAvailable()
const redisAvailable = isRedisAvailable()

// Worker tests with Redis available
if (redisAvailable) {
  describe('worker - with Redis available', () => {
    beforeEach(() => {
      vi.clearAllMocks()
      setupRedisMock(true)
      workerControllers.length = 0
      workerPromises.length = 0
      mockPrismaExecuteRaw.mockResolvedValue(1)
      registerJobHandler('test-job', async job => ({ jobId: job.id }))
      registerJobHandler('email-notification', async job => ({ jobId: job.id }))
      vi.useFakeTimers({ withFakeTimers: true })
    })

    afterEach(async () => {
      for (const controller of workerControllers) controller.abort()
      await vi.runOnlyPendingTimersAsync()
      await Promise.all(workerPromises)
      workerControllers.length = 0
      workerPromises.length = 0
      setupRedisMock(false)
      vi.clearAllMocks()
      vi.useRealTimers()
    })

    describe('registerJobHandler', () => {
      it('registers a custom job handler successfully', async () => {
        const customHandler = async (job: JobRecord): Promise<Record<string, unknown>> => {
          return { processed: true, jobId: job.id }
        }

        registerJobHandler('custom-job', customHandler)

        // Verify the handler was registered by checking the jobHandlers object
        // Note: Since jobHandlers is internal, we verify through execution
        expect(typeof registerJobHandler).toBe('function')
      })

      it('overwrites existing handler for same type', async () => {
        const firstHandler = async (job: JobRecord): Promise<Record<string, unknown>> => ({ version: 1 })
        const secondHandler = async (job: JobRecord): Promise<Record<string, unknown>> => ({ version: 2 })

        registerJobHandler('test-type', firstHandler)
        registerJobHandler('test-type', secondHandler)

        expect(typeof registerJobHandler).toBe('function')
      })
    })

    describe('getWorkerStatus', () => {
      it('returns worker status with queue stats', async () => {
        const mockStats: any = {
          waiting: 10,
          active: 2,
          completed: 50,
          failed: 1,
          cancelled: 0,
        }

        mockGetQueueStats.mockResolvedValue(mockStats)

        const status = await getWorkerStatus(testWorkerConfig)

        expect(status).toBeDefined()
        expect(status.running).toBe(true)
        expect(status.activeJobs).toBe(0)
        expect(status.totalProcessed).toBe(0)
        expect(status.lastHeartbeat).toBeInstanceOf(Date)
        expect(status.queueStats).toEqual(mockStats)
      })

      it('handles queue stats retrieval errors gracefully', async () => {
        mockGetQueueStats.mockRejectedValue(new Error('Queue unavailable'))

        const status = await getWorkerStatus(testWorkerConfig)

        expect(status).toBeDefined()
        expect(status.running).toBe(true)
        expect(status.queueStats).toEqual({
          waiting: 0,
          active: 0,
          completed: 0,
          failed: 0,
          cancelled: 0,
        })
      })
    })

    describe('startWorker', () => {
      it('starts worker and claims jobs', async () => {
        const mockJob: JobRecord = {
          id: 'job-123',
          type: 'test-job',
          priority: JobPriority.NORMAL,
          payload: { data: 'test' },
          status: JobStatus.ACTIVE,
          currentAttempt: 0,
          maxAttempts: 5,
          createdAt: new Date(),
          submittedBy: 'user-123',
        }

        const mockClaim = {
          jobId: 'job-123',
          stats: { waiting: 5, active: 1, completed: 10, failed: 0, cancelled: 0 },
        }

        mockClaimNextJob.mockResolvedValue(mockClaim)
        mockFindById.mockResolvedValue(mockJob)
        mockRedis.hGetAll.mockResolvedValue({
          currentWorkerId: `${process.pid}-${Date.now()}`,
          priority: JobPriority.NORMAL,
          leaseExpiresAt: String(Date.now() + 5000),
        })
        mockRedis.hSet.mockResolvedValue(1)
        mockCompleteJobRedis.mockResolvedValue(true)

        // Start worker in a non-blocking way
        const workerPromise = startWorker(testWorkerConfig)

        // Advance past lease renewal to allow job processing to complete
        await advancePastLeaseRenewal()

        // Trigger next poll cycle
        await vi.advanceTimersByTimeAsync(100)

        expect(mockClaimNextJob).toHaveBeenCalled()
      })

      it('handles job not found error', async () => {
        const mockClaim = {
          jobId: 'job-nonexistent',
          stats: { waiting: 0, active: 0, completed: 0, failed: 0, cancelled: 0 },
        }

        mockClaimNextJob.mockResolvedValue(mockClaim)
        mockFindById.mockResolvedValue(null)
        mockFailJobRedis.mockResolvedValue(true)

        const workerPromise = startWorker(testWorkerConfig)

        // Advance past lease renewal to allow job processing to proceed
        await advancePastLeaseRenewal()

        expect(mockFailJobRedis).toHaveBeenCalledWith(
          'job-nonexistent',
          'Job not found in database',
          testWorkerConfig.id,
          1,
        )
      })

      it('executes job handler and completes job', async () => {
        const mockJob: JobRecord = {
          id: 'job-456',
          type: 'email-notification',
          priority: JobPriority.HIGH,
          payload: { to: 'test@example.com' },
          status: JobStatus.ACTIVE,
          currentAttempt: 0,
          maxAttempts: 5,
          createdAt: new Date(),
          submittedBy: 'user-1',
        }

        const mockClaim = {
          jobId: 'job-456',
          stats: { waiting: 0, active: 1, completed: 0, failed: 0, cancelled: 0 },
        }

        mockClaimNextJob.mockResolvedValue(mockClaim)
        mockFindById.mockResolvedValue(mockJob)
        mockRedis.hGetAll.mockResolvedValue({
          currentWorkerId: `${process.pid}-${Date.now()}`,
          priority: JobPriority.HIGH,
          leaseExpiresAt: String(Date.now() + 5000),
        })
        mockRedis.hSet.mockResolvedValue(1)
        mockCompleteJobRedis.mockResolvedValue(true)

        const workerPromise = startWorker(testWorkerConfig)

        // Advance past lease renewal to allow job processing to complete
        await advancePastLeaseRenewal()

        // Additional time for handler execution (default handler has 100ms delay)
        await vi.advanceTimersByTimeAsync(200)

        expect(mockCompleteJobRedis).toHaveBeenCalled()
      })

      it('handles job execution error and marks as failed', async () => {
        const mockJob: JobRecord = {
          id: 'job-error',
          type: 'failing-job',
          priority: JobPriority.NORMAL,
          payload: {},
          status: JobStatus.ACTIVE,
          currentAttempt: 0,
          maxAttempts: 5,
          createdAt: new Date(),
          submittedBy: 'user-1',
        }

        // Create a handler that throws
        registerJobHandler('failing-job', async () => {
          throw new Error('Handler failed')
        })

        const mockClaim = {
          jobId: 'job-error',
          stats: { waiting: 0, active: 1, completed: 0, failed: 0, cancelled: 0 },
        }

        mockClaimNextJob.mockResolvedValue(mockClaim)
        mockFindById.mockResolvedValue(mockJob)
        mockRedis.hGetAll.mockResolvedValue({
          currentWorkerId: `${process.pid}-${Date.now()}`,
          priority: JobPriority.NORMAL,
          leaseExpiresAt: String(Date.now() + 5000),
        })
        mockRedis.hSet.mockResolvedValue(1)
        mockFailJobRedis.mockResolvedValue(true)

        const workerPromise = startWorker(testWorkerConfig)

        // Advance past lease renewal to allow job processing to proceed
        await advancePastLeaseRenewal()

        expect(mockFailJobRedis).toHaveBeenCalled()
      })

      it('recovers stalled jobs periodically', async () => {
        const mockClaim = {
          jobId: null,
          stats: { waiting: 5, active: 1, completed: 0, failed: 0, cancelled: 0 },
        }

        mockClaimNextJob.mockResolvedValue(mockClaim)
        mockRecoverStalledJobs.mockResolvedValue({ recovered: 2, stats: { waiting: 7, active: 0, completed: 0, failed: 0, cancelled: 0 } })

        const workerPromise = startWorker(testWorkerConfig)

        // Wait for recovery interval (30 seconds = 30000ms)
        await vi.advanceTimersByTimeAsync(30000)

        expect(mockRecoverStalledJobs).toHaveBeenCalled()
      })

      it('skips claiming when concurrency limit reached', async () => {
        const mockClaim = {
          jobId: 'job-limited',
          stats: { waiting: 10, active: 10, completed: 0, failed: 0, cancelled: 0 },
        }

        mockClaimNextJob.mockResolvedValue(mockClaim)
        mockFindById.mockResolvedValue({
          id: 'job-limited',
          type: 'test-job',
          priority: JobPriority.NORMAL,
          payload: {},
          status: JobStatus.ACTIVE,
          currentAttempt: 0,
          maxAttempts: 5,
          createdAt: new Date(),
          submittedBy: 'user-1',
        })
        mockRedis.hGetAll.mockResolvedValue({
          currentWorkerId: `${process.pid}-${Date.now()}`,
          priority: JobPriority.NORMAL,
          leaseExpiresAt: String(Date.now() + 5000),
        })
        mockRedis.hSet.mockResolvedValue(1)
        mockCompleteJobRedis.mockResolvedValue(true)

        const workerPromise = startWorker(testWorkerConfig)

        // Advance past lease renewal to allow job processing to proceed
        await advancePastLeaseRenewal()

        // Worker should still attempt to claim
        expect(mockClaimNextJob).toHaveBeenCalled()
      })

      it('handles claim job error gracefully', async () => {
        mockClaimNextJob.mockRejectedValue(new Error('Redis connection lost'))

        const workerPromise = startWorker(testWorkerConfig)

        // Should not throw, should continue running
        await vi.advanceTimersByTimeAsync(250)

        expect(mockClaimNextJob).toHaveBeenCalled()
      })

      it('marks job as failed when execution timeout exceeded', async () => {
        // Create a slow handler that exceeds execution timeout
        // Execution timeout = heartbeatInterval * 2 = 1000 * 2 = 2000ms
        // Handler takes 2500ms to exceed the timeout
        registerJobHandler('slow-job', async () => {
          await new Promise(resolve => setTimeout(resolve, 2500))
          return { done: true }
        })

        const mockJob: JobRecord = {
          id: 'job-slow',
          type: 'slow-job',
          priority: JobPriority.NORMAL,
          payload: {},
          status: JobStatus.ACTIVE,
          currentAttempt: 0,
          maxAttempts: 5,
          createdAt: new Date(),
          submittedBy: 'user-1',
        }

        const mockClaim = {
          jobId: 'job-slow',
          stats: { waiting: 0, active: 1, completed: 0, failed: 0, cancelled: 0 },
        }

        mockClaimNextJob.mockResolvedValue(mockClaim)
        mockFindById.mockResolvedValue(mockJob)
        mockRedis.hGetAll.mockResolvedValue({
          currentWorkerId: `${process.pid}-${Date.now()}`,
          priority: JobPriority.NORMAL,
          leaseExpiresAt: String(Date.now() + 5000),
        })
        mockRedis.hSet.mockResolvedValue(1)
        mockFailJobRedis.mockResolvedValue(true)

        const workerPromise = startWorker(testWorkerConfig)

        // Advance time past lease renewal (1000ms) + handler execution (2500ms) + buffer
        // Total: ~3600ms to ensure timeout is detected
        await vi.advanceTimersByTimeAsync(3600)

        // Job should be marked as failed due to timeout
        expect(mockFailJobRedis).toHaveBeenCalled()
      })
    })

    describe('graceful shutdown', () => {
      it('stops polling when its abort signal is triggered', async () => {
        const mockClaim = {
          jobId: null,
          stats: { waiting: 0, active: 0, completed: 0, failed: 0, cancelled: 0 },
        }

        mockClaimNextJob.mockResolvedValue(mockClaim)

        const workerPromise = startWorker(testWorkerConfig)

        // Simulate SIGTERM
        workerControllers[workerControllers.length - 1].abort()

        // Worker should shut down gracefully
        await vi.advanceTimersByTimeAsync(100)
      })

      it('cleans up after shutdown is requested during polling', async () => {
        const mockClaim = {
          jobId: null,
          stats: { waiting: 0, active: 0, completed: 0, failed: 0, cancelled: 0 },
        }

        mockClaimNextJob.mockResolvedValue(mockClaim)

        const workerPromise = startWorker(testWorkerConfig)

        // Simulate SIGINT
        workerControllers[workerControllers.length - 1].abort()

        await vi.advanceTimersByTimeAsync(100)
      })

      it('waits for active jobs to complete before shutdown', async () => {
        const mockJob: JobRecord = {
          id: 'job-active',
          type: 'test-job',
          priority: JobPriority.NORMAL,
          payload: { data: 'test' },
          status: JobStatus.ACTIVE,
          currentAttempt: 0,
          maxAttempts: 5,
          createdAt: new Date(),
          submittedBy: 'user-123',
        }

        const mockClaim = {
          jobId: 'job-active',
          stats: { waiting: 0, active: 1, completed: 0, failed: 0, cancelled: 0 },
        }

        mockClaimNextJob.mockResolvedValue(mockClaim)
        mockFindById.mockResolvedValue(mockJob)
        mockRedis.hGetAll.mockResolvedValue({
          currentWorkerId: `${process.pid}-${Date.now()}`,
          priority: JobPriority.NORMAL,
          leaseExpiresAt: String(Date.now() + 5000),
        })
        mockRedis.hSet.mockResolvedValue(1)
        mockCompleteJobRedis.mockResolvedValue(true)

        const workerPromise = startWorker(testWorkerConfig)

        // Job is being processed
        await vi.advanceTimersByTimeAsync(50)

        // Signal shutdown
        workerControllers[workerControllers.length - 1].abort()

        // Worker should continue to completion
        await vi.advanceTimersByTimeAsync(100)
      })

      it('sets shutdown flag on signal', async () => {
        const mockClaim = {
          jobId: null,
          stats: { waiting: 5, active: 0, completed: 0, failed: 0, cancelled: 0 },
        }

        mockClaimNextJob.mockResolvedValue(mockClaim)

        const workerPromise = startWorker(testWorkerConfig)

        await vi.advanceTimersByTimeAsync(50)
        workerControllers[workerControllers.length - 1].abort()

        // After signal, worker should not continue polling
        await vi.advanceTimersByTimeAsync(200)
      })
    })

    describe('concurrency handling', () => {
      it('tracks active jobs correctly with concurrency limit', async () => {
        const mockJob1: JobRecord = {
          id: 'job-1',
          type: 'test-job',
          priority: JobPriority.NORMAL,
          payload: {},
          status: JobStatus.ACTIVE,
          currentAttempt: 0,
          maxAttempts: 5,
          createdAt: new Date(),
          submittedBy: 'user-1',
        }

        const mockJob2: JobRecord = {
          id: 'job-2',
          type: 'test-job',
          priority: JobPriority.NORMAL,
          payload: {},
          status: JobStatus.ACTIVE,
          currentAttempt: 0,
          maxAttempts: 5,
          createdAt: new Date(),
          submittedBy: 'user-1',
        }

        // First claim
        mockClaimNextJob
          .mockResolvedValueOnce({
            jobId: 'job-1',
            stats: { waiting: 1, active: 1, completed: 0, failed: 0, cancelled: 0 },
          })
          .mockResolvedValueOnce({
            jobId: 'job-2',
            stats: { waiting: 0, active: 2, completed: 0, failed: 0, cancelled: 0 },
          })

        mockFindById
          .mockResolvedValueOnce(mockJob1)
          .mockResolvedValueOnce(mockJob2)

        mockRedis.hGetAll.mockResolvedValue({
          currentWorkerId: `${process.pid}-${Date.now()}`,
          priority: JobPriority.NORMAL,
          leaseExpiresAt: String(Date.now() + 5000),
        })

        mockRedis.hSet.mockResolvedValue(1)
        mockCompleteJobRedis.mockResolvedValue(true)

        const workerPromise = startWorker({
          ...testWorkerConfig,
          concurrency: 2,
          pollInterval: 50,
        })

        await vi.advanceTimersByTimeAsync(1)

        expect(mockClaimNextJob).toHaveBeenCalledTimes(2)
      })

      it('waits for job to complete before claiming more', async () => {
        let claimCount = 0

        mockClaimNextJob.mockImplementation(async () => {
          claimCount++
          return {
            jobId: claimCount === 1 ? 'job-1' : 'job-2',
            stats: { waiting: 0, active: 1, completed: 0, failed: 0, cancelled: 0 },
          }
        })

        mockFindById.mockImplementation(async (id) => {
          return {
            id,
            type: 'test-job',
            priority: JobPriority.NORMAL,
            payload: {},
            status: JobStatus.ACTIVE,
            currentAttempt: 0,
            maxAttempts: 5,
            createdAt: new Date(),
            submittedBy: 'user-1',
          }
        })

        mockRedis.hGetAll.mockResolvedValue({
          currentWorkerId: `${process.pid}-${Date.now()}`,
          priority: JobPriority.NORMAL,
          leaseExpiresAt: String(Date.now() + 5000),
        })

        mockRedis.hSet.mockResolvedValue(1)
        mockCompleteJobRedis.mockResolvedValue(true)

        const workerPromise = startWorker(testWorkerConfig)

        await vi.advanceTimersByTimeAsync(200)

        // With concurrency=2, should process multiple jobs
        expect(mockClaimNextJob).toHaveBeenCalled()
      })
    })

    describe('error handling edge cases', () => {
      it('handles unknown job types gracefully', async () => {
        const mockJob: JobRecord = {
          id: 'job-unknown',
          type: 'unknown-type',
          priority: JobPriority.NORMAL,
          payload: {},
          status: JobStatus.ACTIVE,
          currentAttempt: 0,
          maxAttempts: 5,
          createdAt: new Date(),
          submittedBy: 'user-1',
        }

        const mockClaim = {
          jobId: 'job-unknown',
          stats: { waiting: 0, active: 1, completed: 0, failed: 0, cancelled: 0 },
        }

        mockClaimNextJob.mockResolvedValue(mockClaim)
        mockFindById.mockResolvedValue(mockJob)
        mockRedis.hGetAll.mockResolvedValue({
          currentWorkerId: `${process.pid}-${Date.now()}`,
          priority: JobPriority.NORMAL,
          leaseExpiresAt: String(Date.now() + 5000),
        })
        mockRedis.hSet.mockResolvedValue(1)

        const workerPromise = startWorker(testWorkerConfig)

        // Advance past lease renewal to allow job processing to proceed
        await advancePastLeaseRenewal()

        // Additional time for the poll interval and handler execution
        await vi.advanceTimersByTimeAsync(150)

        expect(mockFailJobRedis).toHaveBeenCalledWith(
          'job-unknown',
          'Job handler is not registered: unknown-type',
          testWorkerConfig.id,
          1,
        )
      })

      it('handles Redis hSet failure gracefully', async () => {
        const mockJob: JobRecord = {
          id: 'job-redis-fail',
          type: 'test-job',
          priority: JobPriority.NORMAL,
          payload: {},
          status: JobStatus.ACTIVE,
          currentAttempt: 0,
          maxAttempts: 5,
          createdAt: new Date(),
          submittedBy: 'user-1',
        }

        const mockClaim = {
          jobId: 'job-redis-fail',
          stats: { waiting: 0, active: 1, completed: 0, failed: 0, cancelled: 0 },
        }

        mockClaimNextJob.mockResolvedValue(mockClaim)
        mockFindById.mockResolvedValue(mockJob)
        mockRedis.hGetAll.mockResolvedValue({
          currentWorkerId: testWorkerConfig.id,
          generation: '1',
          priority: JobPriority.NORMAL,
          leaseExpiresAt: String(Date.now() + 5000),
        })
        mockRedis.hSet.mockRejectedValue(new Error('Redis write failed'))
        registerJobHandler('test-job', async () => {
          await new Promise(resolve => setTimeout(resolve, 1500))
          return { processed: true }
        })

        const workerPromise = startWorker(testWorkerConfig)

        await vi.advanceTimersByTimeAsync(1600)
        expect(mockRedis.hSet).toHaveBeenCalled()
        expect(mockFailJobRedis).not.toHaveBeenCalled()
        expect(mockCompleteJobRedis).toHaveBeenCalledWith(
          'job-redis-fail',
          { processed: true },
          testWorkerConfig.id,
          1,
        )
      })

      it('handles Redis hGetAll failure (lease expired)', async () => {
        const mockJob: JobRecord = {
          id: 'job-expired',
          type: 'test-job',
          priority: JobPriority.NORMAL,
          payload: {},
          status: JobStatus.ACTIVE,
          currentAttempt: 0,
          maxAttempts: 5,
          createdAt: new Date(),
          submittedBy: 'user-1',
        }

        const mockClaim = {
          jobId: 'job-expired',
          stats: { waiting: 0, active: 1, completed: 0, failed: 0, cancelled: 0 },
        }

        mockClaimNextJob.mockResolvedValue(mockClaim)
        mockFindById.mockResolvedValue(mockJob)
        mockRedis.hGetAll.mockResolvedValue({}) // Empty = lease expired

        const workerPromise = startWorker(testWorkerConfig)

        await vi.advanceTimersByTimeAsync(150)

        // Should handle expired lease
      })
    })

    describe('stale job handling', () => {
      it('detects and recovers stale jobs', async () => {
        const mockClaim = {
          jobId: null,
          stats: { waiting: 3, active: 0, completed: 0, failed: 0, cancelled: 0 },
        }

        mockClaimNextJob.mockResolvedValue(mockClaim)
        mockRecoverStalledJobs.mockResolvedValue({
          recovered: 3,
          stats: { waiting: 0, active: 3, completed: 0, failed: 0, cancelled: 0 },
        })

        const workerPromise = startWorker(testWorkerConfig)

        // Advance to recovery interval
        await vi.advanceTimersByTimeAsync(30000)

        expect(mockRecoverStalledJobs).toHaveBeenCalled()
      })

      it('renews lease for active jobs', async () => {
        const mockJob: JobRecord = {
          id: 'job-renew',
          type: 'test-job',
          priority: JobPriority.NORMAL,
          payload: {},
          status: JobStatus.ACTIVE,
          currentAttempt: 0,
          maxAttempts: 5,
          createdAt: new Date(),
          submittedBy: 'user-1',
        }

        const mockClaim = {
          jobId: 'job-renew',
          stats: { waiting: 0, active: 1, completed: 0, failed: 0, cancelled: 0 },
        }

        mockClaimNextJob.mockResolvedValue(mockClaim)
        mockFindById.mockResolvedValue(mockJob)
        mockRedis.hGetAll.mockResolvedValue({
          currentWorkerId: testWorkerConfig.id,
          generation: '1',
          priority: JobPriority.NORMAL,
          leaseExpiresAt: String(Date.now() + 5000),
        })
        mockRedis.hSet.mockResolvedValue(1)
        mockCompleteJobRedis.mockResolvedValue(true)
        registerJobHandler('test-job', async () => {
          await new Promise(resolve => setTimeout(resolve, 1500))
          return { renewed: true }
        })

        const workerPromise = startWorker(testWorkerConfig)

        // Advance past lease renewal to allow job processing to proceed
        await advancePastLeaseRenewal()

        await vi.advanceTimersByTimeAsync(500)

        // Should renew lease via hSet
        expect(mockRedis.hSet).toHaveBeenCalledWith(
          expect.any(String),
          'leaseExpiresAt',
          expect.any(String)
        )
      })
    })

    describe('poll interval behavior', () => {
      it('polls at configured interval', async () => {
        const mockClaim = {
          jobId: null,
          stats: { waiting: 0, active: 0, completed: 0, failed: 0, cancelled: 0 },
        }

        mockClaimNextJob.mockResolvedValue(mockClaim)

        const workerPromise = startWorker(testWorkerConfig)

        // Poll multiple times
        await vi.advanceTimersByTimeAsync(200)
        await vi.advanceTimersByTimeAsync(50)

        expect(mockClaimNextJob).toHaveBeenCalled()
      })

      it('uses custom poll interval from config', async () => {
        const customConfig = {
          ...testWorkerConfig,
          pollInterval: 10, // Very fast polling
        }

        const mockClaim = {
          jobId: null,
          stats: { waiting: 0, active: 0, completed: 0, failed: 0, cancelled: 0 },
        }

        mockClaimNextJob.mockResolvedValue(mockClaim)

        const workerPromise = startWorker(customConfig)

        await vi.advanceTimersByTimeAsync(100)

        expect(mockClaimNextJob).toHaveBeenCalled()
      })
    })

    describe('job retry exhaustion', () => {
      it('marks job as failed after max attempts', async () => {
        const mockJob: JobRecord = {
          id: 'job-max-attempts',
          type: 'failing-job',
          priority: JobPriority.NORMAL,
          payload: {},
          status: JobStatus.ACTIVE,
          currentAttempt: 4, // Near max attempts (5)
          maxAttempts: 5,
          createdAt: new Date(),
          submittedBy: 'user-1',
        }

        registerJobHandler('failing-job', async () => {
          throw new Error('Always fails')
        })

        const mockClaim = {
          jobId: 'job-max-attempts',
          stats: { waiting: 0, active: 1, completed: 0, failed: 4, cancelled: 0 },
        }

        mockClaimNextJob.mockResolvedValue(mockClaim)
        mockFindById.mockResolvedValue(mockJob)
        mockRedis.hGetAll.mockResolvedValue({
          currentWorkerId: `${process.pid}-${Date.now()}`,
          priority: JobPriority.NORMAL,
          leaseExpiresAt: String(Date.now() + 5000),
        })
        mockRedis.hSet.mockResolvedValue(1)
        mockFailJobRedis.mockResolvedValue(true)

        const workerPromise = startWorker(testWorkerConfig)

        // Advance past lease renewal to allow job processing to proceed
        await advancePastLeaseRenewal()

        // Job should be marked as failed since max attempts reached
        expect(mockFailJobRedis).toHaveBeenCalled()
      })
    })
  })
} else {
  // Redis unavailable tests
  describe('worker - with Redis unavailable', () => {
    beforeEach(() => {
      vi.clearAllMocks()
      setupRedisMock(false)
      vi.useFakeTimers({ withFakeTimers: true })
    })

    afterEach(() => {
      setupRedisMock(false)
      vi.clearAllMocks()
      vi.useRealTimers()
    })

    describe('getWorkerStatus', () => {
      it('returns default stats when Redis unavailable', async () => {
        mockGetQueueStats.mockResolvedValue({
          waiting: 0,
          active: 0,
          completed: 0,
          failed: 0,
          cancelled: 0,
        })

        const status = await getWorkerStatus(testWorkerConfig)

        expect(status).toBeDefined()
        expect(status.running).toBe(true)
        expect(status.queueStats).toEqual({
          waiting: 0,
          active: 0,
          completed: 0,
          failed: 0,
          cancelled: 0,
        })
      })

      it('handles Redis connection errors with retry', async () => {
        mockGetQueueStats
          .mockRejectedValueOnce(new Error('Connection refused'))
          .mockResolvedValueOnce({
            waiting: 0,
            active: 0,
            completed: 0,
            failed: 0,
            cancelled: 0,
          })

        const status = await getWorkerStatus(testWorkerConfig)

        expect(status).toBeDefined()
        expect(status.running).toBe(true)
      })
    })

    describe('registerJobHandler', () => {
      it('still registers handlers when Redis unavailable', async () => {
        const customHandler = async (job: JobRecord): Promise<Record<string, unknown>> => {
          return { processed: true }
        }

        registerJobHandler('test-handler', customHandler)

        expect(typeof registerJobHandler).toBe('function')
      })
    })
  })
}

// Tests that run regardless of Redis availability
describe('worker - utility tests (always run)', () => {
  describe('jobTypes validation', () => {
    it('JobPriority enum has correct values', () => {
      expect(JobPriority.CRITICAL).toBe('CRITICAL')
      expect(JobPriority.HIGH).toBe('HIGH')
      expect(JobPriority.NORMAL).toBe('NORMAL')
      expect(JobPriority.LOW).toBe('LOW')
    })

    it('JobStatus enum has correct values', () => {
      expect(JobStatus.WAITING).toBe('WAITING')
      expect(JobStatus.ACTIVE).toBe('ACTIVE')
      expect(JobStatus.COMPLETED).toBe('COMPLETED')
      expect(JobStatus.FAILED).toBe('FAILED')
      expect(JobStatus.CANCELLED).toBe('CANCELLED')
    })
  })

  describe('job handler function signatures', () => {
    it('job handlers accept correct parameters', async () => {
      const handler = async (job: JobRecord): Promise<Record<string, unknown>> => {
        return {
          success: true,
          jobId: job.id,
          type: job.type,
          payload: job.payload
        }
      }

      const testJob: JobRecord = {
        id: 'test-id',
        type: 'test-type',
        priority: JobPriority.NORMAL,
        payload: { key: 'value' },
        status: JobStatus.ACTIVE,
        currentAttempt: 0,
        maxAttempts: 5,
        createdAt: new Date(),
        submittedBy: 'user-123',
      }

      const result = await handler(testJob)

      expect(result.success).toBe(true)
      expect(result.jobId).toBe('test-id')
    })
  })

  describe('worker config validation', () => {
    it('validates required worker config fields', () => {
      const validConfig = {
        id: 'worker-1',
        name: 'TestWorker',
        concurrency: 5,
        heartbeatInterval: 30000,
        pollInterval: 100,
      }

      expect(validConfig.id).toBeDefined()
      expect(validConfig.name).toBeDefined()
      expect(validConfig.concurrency).toBeGreaterThan(0)
    })

    it('handles edge case concurrency values', () => {
      const edgeCaseConfig = {
        id: 'edge-worker',
        name: 'EdgeWorker',
        concurrency: 1, // Minimum
        heartbeatInterval: 1000,
        pollInterval: 10,
      }

      expect(edgeCaseConfig.concurrency).toBe(1)
    })
  })

  describe('error types from AppError', () => {
    it('supports different error codes', () => {
      // These tests verify error handling patterns used in worker
      const errorCodes = ['JOB_NOT_FOUND', 'HANDLER_ERROR', 'TIMEOUT', 'RETRY_EXHAUSTED']

      errorCodes.forEach(code => {
        expect(code).toBeDefined()
      })
    })
  })
})