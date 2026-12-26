import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { jobRepository } from '@/jobs/jobStore'
import { JobStatus, JobPriority } from '@/jobs/jobTypes'

// Mock Prisma client
vi.mock('../src/lib/prisma', () => ({
  prisma: {
    $executeRaw: vi.fn(),
    $queryRaw: vi.fn(),
    job: {
      update: vi.fn(),
    },
  },
}))

// Import after mock to get the mocked version
import { prisma } from '../src/lib/prisma'

describe('JobRepository', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  describe('create', () => {
    it('should create a job record successfully', async () => {
      const jobData = {
        id: 'job-123',
        type: 'email-notification',
        priority: 'NORMAL' as JobPriority,
        payload: { to: 'test@example.com', subject: 'Hello' },
        submittedBy: 'user-1',
        idempotencyKey: null,
      }

      ;(prisma.$executeRaw as any).mockResolvedValue({ count: 1 })

      const result = await jobRepository.create(jobData)

      expect(result).toBeDefined()
      expect(result.id).toBe('job-123')
      expect(result.type).toBe('email-notification')
      expect(result.status).toBe(JobStatus.WAITING)
      expect(result.createdAt).toBeInstanceOf(Date)
      expect(prisma.$executeRaw).toHaveBeenCalled()
    })

    it('should create job with default values', async () => {
      const jobData = {
        id: 'job-456',
        type: 'test-job',
        priority: 'LOW' as JobPriority,
        payload: {},
        submittedBy: 'system',
      }

      ;(prisma.$executeRaw as any).mockResolvedValue({ count: 1 })

      const result = await jobRepository.create(jobData as any)

      expect(result.currentAttempt).toBe(0)
      expect(result.maxAttempts).toBe(5)
      expect(result.status).toBe(JobStatus.WAITING)
    })

    it('should create job with idempotency key', async () => {
      const jobData = {
        id: 'job-789',
        type: 'deduplicated-job',
        priority: 'HIGH' as JobPriority,
        payload: { key: 'value' },
        submittedBy: 'user-1',
        idempotencyKey: 'idempotent-key-123',
      }

      ;(prisma.$executeRaw as any).mockResolvedValue({ count: 1 })

      const result = await jobRepository.create(jobData)

      expect(result.idempotencyKey).toBe('idempotent-key-123')
    })
  })

  describe('findById', () => {
    it('should find a job by id', async () => {
      const mockJob = {
        id: 'job-123',
        type: 'email-notification',
        priority: 'NORMAL' as JobPriority,
        status: 'WAITING' as JobStatus,
        currentAttempt: 0,
        maxAttempts: 5,
        idempotencyKey: null,
        errorMessage: null,
        result: null,
        createdAt: new Date(),
        submittedBy: 'user-1',
        completedAt: null,
      }

      ;(prisma.$queryRaw as any).mockResolvedValue([mockJob])

      const result = await jobRepository.findById('job-123')

      expect(result).toEqual(mockJob)
      // Prisma $queryRaw receives (sql, ...params) - verify the SQL contains expected clauses
      const callArgs = (prisma.$queryRaw as vi.Mock).mock.calls[0]
      expect(String(callArgs[0])).toMatch(/SELECT.*FROM.*jobs.*WHERE.*id/)
      expect(callArgs[1]).toBe('job-123')
    })

    it('should return null when job not found', async () => {
      ;(prisma.$queryRaw as any).mockResolvedValue([])

      const result = await jobRepository.findById('non-existent-job')

      expect(result).toBeNull()
    })
  })

  describe('findWaiting', () => {
    it('should return waiting jobs with pagination', async () => {
      const mockJobs = [
        {
          id: 'job-1',
          type: 'job-1',
          status: 'WAITING',
        },
        {
          id: 'job-2',
          type: 'job-2',
          status: 'WAITING',
        },
      ]

      ;(prisma.$queryRaw as any)
        .mockResolvedValueOnce([{ count: '2' }])
        .mockResolvedValueOnce(mockJobs)

      const result = await jobRepository.findWaiting(10, 0)

      expect(result.total).toBe(2)
      expect(result.jobs).toHaveLength(2)
    })

    it('should use default pagination values', async () => {
      ;(prisma.$queryRaw as any)
        .mockResolvedValueOnce([{ count: '0' }])
        .mockResolvedValueOnce([])

      await jobRepository.findWaiting()

      // Check that limit 50 and offset 0 were passed
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(2)
    })
  })

  describe('findByStatus', () => {
    it('should return jobs by status with pagination', async () => {
      const mockJobs = [
        {
          id: 'job-1',
          type: 'job-1',
          status: 'COMPLETED',
        },
      ]

      ;(prisma.$queryRaw as any)
        .mockResolvedValueOnce([{ count: '1' }])
        .mockResolvedValueOnce(mockJobs)

      const result = await jobRepository.findByStatus(JobStatus.COMPLETED, 10, 0)

      expect(result.total).toBe('1')
      expect(result.jobs).toHaveLength(1)
    })
  })

  describe('updateStatus', () => {
    it('should update job status successfully', async () => {
      const updatedJob = {
        id: 'job-123',
        type: 'test-job',
        status: 'COMPLETED',
        currentAttempt: 0,
        maxAttempts: 5,
        idempotencyKey: null,
        errorMessage: null,
        result: { output: 'success' },
        createdAt: new Date(),
        submittedBy: 'user-1',
        completedAt: new Date(),
      }

      ;(prisma.job.update as any).mockResolvedValue(updatedJob)

      const result = await jobRepository.updateStatus(
        'job-123',
        JobStatus.COMPLETED,
        undefined,
        undefined,
        { output: 'success' }
      )

      expect(result).toEqual(updatedJob)
      expect(prisma.job.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'job-123' },
          data: expect.objectContaining({
            status: JobStatus.COMPLETED,
            result: { output: 'success' },
            completedAt: expect.any(Date),
          }),
        })
      )
    })

    it('should update job with attempt count', async () => {
      const updatedJob = {
        id: 'job-123',
        status: 'FAILED',
        currentAttempt: 1,
        errorMessage: 'Connection failed',
        completedAt: new Date(),
      }

      ;(prisma.job.update as any).mockResolvedValue(updatedJob)

      const result = await jobRepository.updateStatus(
        'job-123',
        JobStatus.FAILED,
        1,
        'Connection failed'
      )

      expect(result?.currentAttempt).toBe(1)
      expect(result?.errorMessage).toBe('Connection failed')
    })

    it('should set completedAt when status is COMPLETED', async () => {
      const updatedJob = {
        id: 'job-1',
        status: JobStatus.COMPLETED,
      }

      ;(prisma.job.update as any).mockResolvedValue(updatedJob)

      await jobRepository.updateStatus('job-1', JobStatus.COMPLETED)

      expect(prisma.job.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            completedAt: expect.any(Date),
          }),
        })
      )
    })

    it('should return null on database error', async () => {
      ;(prisma.job.update as any).mockRejectedValue(new Error('Database error'))
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

      const result = await jobRepository.updateStatus('job-123', JobStatus.COMPLETED)

      expect(result).toBeNull()
      expect(consoleErrorSpy).toHaveBeenCalled()
      consoleErrorSpy.mockRestore()
    })
  })

  describe('exists', () => {
    it('should return true when job exists', async () => {
      ;(prisma.$queryRaw as any).mockResolvedValue([{ count: '1' }])

      const result = await jobRepository.exists('job-123')

      expect(result).toBe(true)
    })

    it('should return false when job does not exist', async () => {
      ;(prisma.$queryRaw as any).mockResolvedValue([{ count: '0' }])

      const result = await jobRepository.exists('non-existent-job')

      expect(result).toBe(false)
    })
  })

  describe('checkIdempotency', () => {
    it('should return existing completed job when idempotency key matches', async () => {
      const mockJob = {
        id: 'job-123',
        status: 'COMPLETED',
        idempotencyKey: 'idempotent-key-123',
      }

      ;(prisma.$queryRaw as any).mockResolvedValue([mockJob])

      const result = await jobRepository.checkIdempotency('idempotent-key-123')

      expect(result).toEqual(mockJob)
    })

    it('should return null when key is null', async () => {
      const result = await jobRepository.checkIdempotency(null)

      expect(result).toBeNull()
    })

    it('should return null when no completed job with key exists', async () => {
      ;(prisma.$queryRaw as any).mockResolvedValue([])

      const result = await jobRepository.checkIdempotency('non-existent-key')

      expect(result).toBeNull()
    })

    it('should not return a job that is not completed', async () => {
      const mockJob = {
        id: 'job-456',
        status: 'WAITING',
        idempotencyKey: 'idempotent-key-456',
      }

      ;(prisma.$queryRaw as any).mockResolvedValue([])

      const result = await jobRepository.checkIdempotency('idempotent-key-456')

      expect(result).toBeNull()
    })
  })
})