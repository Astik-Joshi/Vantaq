import { afterEach, describe, expect, it, vi } from 'vitest'
import type { JobRecord } from '../src/jobs/jobTypes'

const mocks = vi.hoisted(() => ({
  claimNextJob: vi.fn(),
  completeJobRedis: vi.fn(),
  failJobRedis: vi.fn(),
  getQueueStats: vi.fn(),
  recoverStalledJobs: vi.fn(),
  findById: vi.fn(),
}))

vi.mock('../src/jobs/queueCoordinator', () => ({
  claimNextJob: mocks.claimNextJob,
  completeJobRedis: mocks.completeJobRedis,
  failJobRedis: mocks.failJobRedis,
  releaseJob: vi.fn(),
  getQueueStats: mocks.getQueueStats,
  recoverStalledJobs: mocks.recoverStalledJobs,
}))

vi.mock('../src/jobs/jobStore', () => ({
  jobRepository: { findById: mocks.findById },
}))

vi.mock('../src/lib/prisma', () => ({
  prisma: { $executeRaw: vi.fn().mockResolvedValue(1) },
}))

vi.mock('../src/workflows/workflowExecutor', () => ({
  advanceWorkflowExecution: vi.fn().mockResolvedValue(undefined),
}))

import { registerJobHandler, startWorker } from '../src/jobs/worker'

describe('worker concurrency', () => {
  afterEach(() => {
    vi.clearAllMocks()
    delete (globalThis as Record<string, unknown>).redis
  })

  it('executes claimed jobs concurrently up to configured concurrency', async () => {
    let claimCount = 0
    mocks.claimNextJob.mockImplementation(async () => {
      claimCount++
      const index = claimCount
      return index <= 2
        ? { jobId: `job-${index}`, generation: 1, stats: {} }
        : { jobId: null, stats: {} }
    })
    mocks.findById.mockImplementation(async (id: string) => ({
      id,
      type: 'concurrency-test',
      payload: {},
      priority: 'NORMAL',
    } as JobRecord))
    mocks.completeJobRedis.mockResolvedValue(true)

    let started = 0
    let release!: () => void
    const bothStarted = new Promise<void>(resolve => {
      const unblock = () => resolve()
      release = unblock
    })
    registerJobHandler('concurrency-test', async () => {
      started++
      if (started === 2) release()
      await bothStarted
      return { done: true }
    })

    const controller = new AbortController()
    const worker = startWorker({
      id: 'concurrency-worker',
      name: 'Concurrency worker',
      concurrency: 2,
      heartbeatInterval: 30000,
      pollInterval: 1,
      signal: controller.signal,
    })

    await bothStarted
    expect(started).toBe(2)
    controller.abort()
    await worker

    expect(mocks.completeJobRedis).toHaveBeenCalledTimes(2)
  })
})
