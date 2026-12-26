import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  enqueueJob,
  dequeueJob,
  getQueueCounts,
  removeFromQueue,
  requeueJob,
  peekQueue,
  listWaitingJobs,
  clearWaitingQueues,
} from '@/jobs/priorityQueue'
import { jobRepository } from '@/jobs/jobStore'
import { JobPriority, JobStatus } from '@/jobs/jobTypes'

// Mock the job store
vi.mock('@/jobs/jobStore', () => ({
  jobRepository: {
    findById: vi.fn(),
  },
}))

// Create a mock Redis client factory
function createMockRedisClient(): any {
  const store: Record<string, { score: number; value: string }[]> = {}

  return {
    zAdd: vi.fn(async (key: string, { score, value }: { score: number; value: string }) => {
      if (!store[key]) store[key] = []
      store[key].push({ score, value })
    }),
    zPopMin: vi.fn(async (key: string) => {
      if (!store[key] || store[key].length === 0) return null
      // Sort by score ascending (FIFO with negated timestamps)
      store[key].sort((a: any, b: any) => a.score - b.score)
      return store[key].shift()
    }),
    zCard: vi.fn(async (key: string) => store[key]?.length || 0),
    zRem: vi.fn(async (key: string, value: string) => {
      if (store[key]) {
        const idx = store[key].findIndex((item: any) => item.value === value)
        if (idx >= 0) store[key].splice(idx, 1)
      }
      return 1
    }),
    zRange: vi.fn(async (key: string, start: number, stop: number) => {
      if (!store[key]) return []
      // Sort by score ascending for FIFO
      const sorted = [...store[key]].sort((a: any, b: any) => a.score - b.score)
      return sorted.slice(start, stop + 1).map((item: any) => item.value)
    }),
    del: vi.fn(async (key: string) => {
      delete store[key]
    }),
    _getStore: () => store,
  }
}

// Helper to set global Redis
function setGlobalRedis(redis: any) {
  ;(globalThis as any).redis = redis
}

function clearGlobalRedis() {
  delete (globalThis as any).redis
}

describe('PriorityQueue', () => {
  let mockRedisClient: any
  let consoleWarnSpy: any

  beforeEach(() => {
    mockRedisClient = createMockRedisClient()
    setGlobalRedis(mockRedisClient)
    vi.clearAllMocks()
    consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    ;(jobRepository.findById as any).mockImplementation(async (jobId: string) => ({
      id: jobId,
      name: `Test Job ${jobId}`,
      priority: 'NORMAL' as JobPriority,
      status: 'WAITING' as JobStatus,
      createdAt: new Date(),
      updatedAt: new Date(),
      inputs: {},
      outputs: null,
      maxRetries: 3,
      retryCount: 0,
      lastError: null,
    }))
  })

  afterEach(() => {
    clearGlobalRedis()
    if (consoleWarnSpy) {
      consoleWarnSpy.mockRestore()
    }
    vi.clearAllMocks()
  })

  describe('enqueueJob', () => {
    it('should enqueue a job to the correct priority queue', async () => {
      const job = {
        id: 'job-1',
        name: 'Test Job',
        priority: 'CRITICAL' as JobPriority,
        status: 'WAITING' as JobStatus,
        createdAt: new Date('2024-01-01T00:00:00Z'),
        updatedAt: new Date(),
        inputs: {},
        outputs: null,
        maxRetries: 3,
        retryCount: 0,
        lastError: null,
      }

      await enqueueJob(job)

      const store = mockRedisClient._getStore()
      expect(store['job_queue:waiting:critical']).toBeDefined()
      const added = store['job_queue:waiting:critical'].find(
        (item: any) => item.value === 'job-1'
      )
      expect(added).toBeDefined()
      // Score should be negated timestamp for FIFO ordering
      expect(added.score).toBe(-job.createdAt.getTime())
    })

    it('should return without error when Redis is not available', async () => {
      clearGlobalRedis()

      const job = {
        id: 'job-1',
        name: 'Test Job',
        priority: 'NORMAL' as JobPriority,
        status: 'WAITING' as JobStatus,
        createdAt: new Date(),
        updatedAt: new Date(),
        inputs: {},
        outputs: null,
        maxRetries: 3,
        retryCount: 0,
        lastError: null,
      }

      // Should not throw
      await expect(enqueueJob(job)).resolves.toBeUndefined()
    })

    it('should enqueue to LOW priority queue', async () => {
      const job = {
        id: 'job-low',
        name: 'Low Priority Job',
        priority: 'LOW' as JobPriority,
        status: 'WAITING' as JobStatus,
        createdAt: new Date(),
        updatedAt: new Date(),
        inputs: {},
        outputs: null,
        maxRetries: 3,
        retryCount: 0,
        lastError: null,
      }

      await enqueueJob(job)

      const store = mockRedisClient._getStore()
      expect(store['job_queue:waiting:low']).toBeDefined()
    })
  })

  describe('dequeueJob', () => {
    it('should dequeue highest priority job from CRITICAL queue', async () => {
      const job = {
        id: 'job-critical',
        name: 'Critical Job',
        priority: 'CRITICAL' as JobPriority,
        status: 'WAITING' as JobStatus,
        createdAt: new Date(),
        updatedAt: new Date(),
        inputs: {},
        outputs: null,
        maxRetries: 3,
        retryCount: 0,
        lastError: null,
      }

      ;(jobRepository.findById as any).mockResolvedValue(job)

      await enqueueJob(job)
      const result = await dequeueJob()

      expect(result).toEqual(job)
    })

    it('should scan lower priorities when CRITICAL is empty', async () => {
      const normalJob = {
        id: 'job-normal',
        name: 'Normal Job',
        priority: 'NORMAL' as JobPriority,
        status: 'WAITING' as JobStatus,
        createdAt: new Date(),
        updatedAt: new Date(),
        inputs: {},
        outputs: null,
        maxRetries: 3,
        retryCount: 0,
        lastError: null,
      }

      ;(jobRepository.findById as any).mockResolvedValue(normalJob)

      await enqueueJob(normalJob)
      const result = await dequeueJob()

      expect(result).toEqual(normalJob)
    })

    it('should return null when all queues are empty', async () => {
      const result = await dequeueJob()
      expect(result).toBeNull()
    })

    it('should return null when Redis is not available', async () => {
      clearGlobalRedis()

      const result = await dequeueJob()
      expect(result).toBeNull()
      expect(console.warn).toHaveBeenCalled()
    })
  })

  describe('getQueueCounts', () => {
    it('should return correct counts for all priority levels', async () => {
      // Add jobs to different queues
      const criticalJob = {
        id: 'job-c1',
        priority: 'CRITICAL' as JobPriority,
        createdAt: new Date(),
        updatedAt: new Date(),
        inputs: {},
        maxRetries: 3,
        retryCount: 0,
        lastError: null,
      }
      const highJob = {
        id: 'job-h1',
        priority: 'HIGH' as JobPriority,
        createdAt: new Date(),
        updatedAt: new Date(),
        inputs: {},
        maxRetries: 3,
        retryCount: 0,
        lastError: null,
      }

      await enqueueJob(criticalJob as any)
      await enqueueJob(highJob as any)

      const counts = await getQueueCounts()

      expect(counts.CRITICAL).toBe(1)
      expect(counts.HIGH).toBe(1)
      expect(counts.NORMAL).toBe(0)
      expect(counts.LOW).toBe(0)
    })

    it('should return zeros when Redis is not available', async () => {
      clearGlobalRedis()

      const counts = await getQueueCounts()

      expect(counts).toEqual({
        CRITICAL: 0,
        HIGH: 0,
        NORMAL: 0,
        LOW: 0,
      })
    })
  })

  describe('removeFromQueue', () => {
    it('should remove job from all priority queues', async () => {
      const job = {
        id: 'job-to-remove',
        priority: 'NORMAL' as JobPriority,
        createdAt: new Date(),
        updatedAt: new Date(),
        inputs: {},
        maxRetries: 3,
        retryCount: 0,
        lastError: null,
      }

      await enqueueJob(job as any)
      await removeFromQueue('job-to-remove')

      const store = mockRedisClient._getStore()
      const inAllQueues = Object.values(store).some(
        (items: any[]) => items && items.some((item: any) => item.value === 'job-to-remove')
      )
      expect(inAllQueues).toBe(false)
    })

    it('should return without error when Redis is not available', async () => {
      clearGlobalRedis()

      // Should not throw
      await expect(removeFromQueue('any-job-id')).resolves.toBeUndefined()
    })
  })

  describe('requeueJob', () => {
    it('should remove and re-add job to queue', async () => {
      const originalDate = new Date('2024-01-01T00:00:00Z')
      const job = {
        id: 'job-requeue',
        priority: 'HIGH' as JobPriority,
        createdAt: originalDate,
        updatedAt: new Date(),
        inputs: {},
        maxRetries: 3,
        retryCount: 0,
        lastError: null,
      }

      await enqueueJob(job as any)
      await requeueJob(job as any)

      // Should exist in queue
      const result = await dequeueJob()
      expect(result).toBeDefined()
    })
  })

  describe('peekQueue', () => {
    it('should peek at next job without removing it', async () => {
      const job = {
        id: 'job-peek',
        priority: 'NORMAL' as JobPriority,
        status: 'WAITING' as JobStatus,
        createdAt: new Date(),
        updatedAt: new Date(),
        inputs: {},
        outputs: null,
        maxRetries: 3,
        retryCount: 0,
        lastError: null,
      }

      ;(jobRepository.findById as any).mockResolvedValue(job)

      await enqueueJob(job as any)
      const result = await peekQueue()

      expect(result).toEqual(job)

      // Job should still be in queue
      const result2 = await dequeueJob()
      expect(result2).toEqual(job)
    })

    it('should return null when queue is empty', async () => {
      const result = await peekQueue()
      expect(result).toBeNull()
    })

    it('should return null when Redis is not available', async () => {
      clearGlobalRedis()

      const result = await peekQueue()
      expect(result).toBeNull()
    })
  })

  describe('listWaitingJobs', () => {
    it('should list waiting jobs with pagination', async () => {
      const jobs = Array.from({ length: 5 }, (_, i) => ({
        id: `job-${i}`,
        priority: 'NORMAL' as JobPriority,
        status: 'WAITING' as JobStatus,
        createdAt: new Date(),
        updatedAt: new Date(),
        inputs: {},
        outputs: null,
        maxRetries: 3,
        retryCount: 0,
        lastError: null,
      }))

      jobs.forEach((job) => {
        ;(jobRepository.findById as any).mockResolvedValue(job)
      })

      jobs.forEach((job) => enqueueJob(job as any))

      const result = await listWaitingJobs(0, 3)

      expect(result.length).toBeLessThanOrEqual(3)
    })

    it('should return empty array when Redis is not available', async () => {
      clearGlobalRedis()

      const result = await listWaitingJobs()
      expect(result).toEqual([])
    })

    it('should return empty array when queues are empty', async () => {
      const result = await listWaitingJobs()
      expect(result).toEqual([])
    })
  })

  describe('clearWaitingQueues', () => {
    it('should clear all waiting queues', async () => {
      const job = {
        id: 'temp-job',
        priority: 'NORMAL' as JobPriority,
        createdAt: new Date(),
        updatedAt: new Date(),
        inputs: {},
        maxRetries: 3,
        retryCount: 0,
        lastError: null,
      }

      await enqueueJob(job as any)

      const countsBefore = await getQueueCounts()
      expect(countsBefore.NORMAL).toBe(1)

      await clearWaitingQueues()

      const countsAfter = await getQueueCounts()
      expect(countsAfter.NORMAL).toBe(0)
    })

    it('should return without error when Redis is not available', async () => {
      clearGlobalRedis()

      // Should not throw
      await expect(clearWaitingQueues()).resolves.toBeUndefined()
    })
  })
})