import { randomUUID } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import type { RedisClientType } from 'redis'
import { prisma } from '../../src/lib/prisma'
import { submitJobHandler } from '../../src/jobs/submitJob'
import { enqueueJob, claimNextJob, completeJobRedis, recoverStalledJobs } from '../../src/jobs/queueCoordinator'
import { JobPriority } from '../../src/jobs/jobTypes'
import { registerJobHandler, startWorker } from '../../src/jobs/worker'
import { getDeadLetter, listDeadLetters, replayDeadLetter } from '../../src/jobs/deadLetter'
import {
  cancelWorkflowExecution,
  getWorkflowExecutionHistory,
  pauseWorkflowExecution,
  resumeWorkflowExecution,
  startWorkflowExecution,
} from '../../src/workflows/workflowExecutor'
import { WorkflowDefinitionSchema } from '../../src/workflows/workflowTypes'
import type { WorkflowDefinition } from '../../src/workflows/workflowTypes'

interface RunningWorker {
  controller: AbortController
  completion: Promise<void>
}

const workers: RunningWorker[] = []

function getRedisClient(): RedisClientType {
  const client = (globalThis as Record<string, unknown>).redis
  if (!client) throw new Error('Integration Redis client was not initialized')
  return client as RedisClientType
}

async function waitFor<T>(read: () => Promise<T>, isReady: (value: T) => boolean, label: string): Promise<T> {
  const deadline = Date.now() + 12000
  while (Date.now() < deadline) {
    const value = await read()
    if (isReady(value)) return value
    await new Promise(resolve => setTimeout(resolve, 25))
  }
  throw new Error(`Timed out waiting for ${label}`)
}

function launchWorker(id: string, concurrency = 2, heartbeatInterval = 30000): RunningWorker {
  const controller = new AbortController()
  const worker = {
    controller,
    completion: startWorker({
      id,
      name: id,
      concurrency,
      heartbeatInterval,
      pollInterval: 5,
      jobTimeoutMs: 10000,
      signal: controller.signal,
    }),
  }
  workers.push(worker)
  return worker
}

async function createWorkflow(definition: WorkflowDefinition): Promise<string> {
  const user = await prisma.user.create({
    data: { id: randomUUID(), email: `${randomUUID()}@integration.test` },
  })
  const project = await prisma.project.create({
    data: { id: randomUUID(), name: 'integration', slug: randomUUID(), ownerId: user.id },
  })
  const workflow = await prisma.workflow.create({
    data: { id: randomUUID(), name: 'integration workflow', projectId: project.id, definition },
  })
  return workflow.id
}

afterEach(async () => {
  for (const worker of workers) worker.controller.abort()
  await Promise.all(workers.map(worker => worker.completion))
  workers.length = 0
})

describe('isolated PostgreSQL + Redis queue/workflow integration', () => {
  it('submits through the API handler and executes through two competing workers', async () => {
    const type = `integration-${randomUUID()}`
    let active = 0
    let maxActive = 0
    const executions = new Map<string, number>()
    registerJobHandler(type, async job => {
      active++
      maxActive = Math.max(maxActive, active)
      executions.set(job.id, (executions.get(job.id) ?? 0) + 1)
      await new Promise(resolve => setTimeout(resolve, 60))
      active--
      return { result: job.payload.value }
    })

    const ids: string[] = []
    for (let index = 0; index < 12; index++) {
      const idempotencyKey = `integration-${randomUUID()}`
      const result = await submitJobHandler(new Request('http://localhost/jobs', {
        method: 'POST',
        body: JSON.stringify({
          type,
          priority: JobPriority.NORMAL,
          payload: { value: index },
          idempotencyKey,
        }),
      }), 'integration-user')
      expect(result.success).toBe(true)
      ids.push(result.job!.id)
    }

    launchWorker('integration-worker-a', 2)
    launchWorker('integration-worker-b', 2)
    const jobs = await waitFor(
      async () => prisma.$queryRaw<{ id: string; status: string; result: { result: number } | null; generation: number }[]>`
        SELECT id, status, result, generation FROM jobs
        WHERE id = ANY(${ids}::text[]) ORDER BY id
      `,
      rows => rows.length === ids.length && rows.every(job => job.status === 'COMPLETED'),
      'all submitted jobs to complete',
    )

    expect(maxActive).toBeGreaterThan(1)
    expect(new Set(jobs.map(job => job.id)).size).toBe(ids.length)
    expect(jobs.every(job => job.generation === 1)).toBe(true)
    expect(jobs.every(job => executions.get(job.id) === 1)).toBe(true)
    expect(jobs.map(job => job.result?.result).sort()).toEqual(
      Array.from({ length: 12 }, (_, index) => index).sort(),
    )
  })

  it('reclaims expired leases with a new fencing generation and rejects stale completion', async () => {
    const jobId = `fenced-${randomUUID()}`
    await enqueueJob({
      id: jobId,
      type: 'fencing-integration',
      priority: JobPriority.NORMAL,
      payload: {},
      submittedBy: 'integration',
      maxAttempts: 3,
    })

    const first = await claimNextJob(undefined, 'stale-worker')
    expect(first.jobId).toBe(jobId)
    expect(first.generation).toBe(1)
    await prisma.$executeRaw`
      UPDATE jobs SET lease_expires_at = NOW() - INTERVAL '1 second'
      WHERE id = ${jobId} AND current_worker_id = 'stale-worker'
    `
    const recovery = await recoverStalledJobs()
    expect(recovery.recovered).toBe(1)

    const second = await claimNextJob(undefined, 'current-worker')
    expect(second.jobId).toBe(jobId)
    expect(second.generation).toBe(2)
    expect(await completeJobRedis(jobId, { stale: true }, 'stale-worker', first.generation)).toBe(false)
    expect(await completeJobRedis(jobId, { current: true }, 'current-worker', second.generation)).toBe(true)

    const row = await prisma.$queryRaw<{ status: string; result: { current?: boolean } }[]>`
      SELECT status, result FROM jobs WHERE id = ${jobId}
    `
    expect(row[0]).toEqual({ status: 'COMPLETED', result: { current: true } })
  })

  it('renews leases and prevents an expired worker from overwriting the reclaimed attempt', async () => {
    const type = `lease-${randomUUID()}`
    let calls = 0
    let firstStarted!: () => void
    let releaseFirst!: () => void
    const started = new Promise<void>(resolve => { firstStarted = resolve })
    const firstHandler = new Promise<void>(resolve => { releaseFirst = resolve })
    registerJobHandler(type, async () => {
      calls++
      if (calls === 1) {
        firstStarted()
        await firstHandler
        return { owner: 'expired' }
      }
      return { owner: 'reclaimed' }
    })
    const jobId = `lease-${randomUUID()}`
    await enqueueJob({
      id: jobId,
      type,
      priority: JobPriority.NORMAL,
      payload: {},
      submittedBy: 'integration',
      maxAttempts: 3,
    })

    launchWorker('lease-worker-old', 1, 3000)
    await started
    await prisma.$executeRaw`
      UPDATE jobs SET lease_expires_at = NOW() + INTERVAL '2 seconds'
      WHERE id = ${jobId}
    `
    const renewed = await waitFor(
      () => prisma.$queryRaw<{ lease_expires_at: Date }[]>`
        SELECT lease_expires_at FROM jobs WHERE id = ${jobId}
      `,
      rows => rows[0].lease_expires_at.getTime() > Date.now() + 50000,
      'active lease renewal',
    )
    expect(renewed[0].lease_expires_at.getTime()).toBeGreaterThan(Date.now() + 50000)

    await prisma.$executeRaw`
      UPDATE jobs SET lease_expires_at = NOW() - INTERVAL '1 second'
      WHERE id = ${jobId}
    `
    expect((await recoverStalledJobs()).recovered).toBe(1)
    launchWorker('lease-worker-new', 1, 3000)
    await waitFor(
      () => prisma.$queryRaw<{ status: string; result: { owner: string } | null }[]>`
        SELECT status, result FROM jobs WHERE id = ${jobId}
      `,
      rows => rows[0]?.status === 'COMPLETED',
      'reclaimed worker completion',
    )

    releaseFirst()
    await waitFor(
      () => prisma.$queryRaw<{ generation: number; result: { owner: string } | null }[]>`
        SELECT generation, result FROM jobs WHERE id = ${jobId}
      `,
      rows => calls === 2 && rows[0]?.generation === 2,
      'stale worker to finish after generation two',
    )
    const final = await prisma.$queryRaw<{ status: string; generation: number; result: { owner: string } }[]>`
      SELECT status, generation, result FROM jobs WHERE id = ${jobId}
    `
    expect(final[0]).toEqual({ status: 'COMPLETED', generation: 2, result: { owner: 'reclaimed' } })
  })

  it('rebuilds Redis scheduling from PostgreSQL after Redis disconnects', async () => {
    const jobId = `redis-recovery-${randomUUID()}`
    const redisClient = getRedisClient()
    await redisClient.disconnect()
    try {
      await expect(enqueueJob({
        id: jobId,
        type: 'redis-recovery-integration',
        priority: JobPriority.HIGH,
        payload: {},
        submittedBy: 'integration',
      })).rejects.toThrow()

      const durable = await prisma.$queryRaw<{ status: string }[]>`
        SELECT status FROM jobs WHERE id = ${jobId}
      `
      expect(durable[0]?.status).toBe('WAITING')
    } finally {
      if (!redisClient.isOpen) await redisClient.connect()
    }
    const reconciliation = await recoverStalledJobs()
    expect(reconciliation.stats.waiting).toBeGreaterThan(0)
    const claim = await claimNextJob(undefined, 'recovery-worker')
    expect(claim.jobId).toBe(jobId)
  })

  it('retries failed handlers and leaves exhausted jobs in the terminal dead-letter state', async () => {
    const retryType = `retry-${randomUUID()}`
    const deadType = `dead-${randomUUID()}`
    let retryCalls = 0
    let deadCalls = 0
    registerJobHandler(retryType, async () => {
      retryCalls++
      if (retryCalls === 1) throw new Error('retry once')
      return { retried: true }
    })
    registerJobHandler(deadType, async () => {
      deadCalls++
      throw new Error('no attempts left')
    })

    const retryId = `retry-${randomUUID()}`
    const deadId = `dead-${randomUUID()}`
    await enqueueJob({
      id: retryId,
      type: retryType,
      priority: JobPriority.NORMAL,
      payload: {},
      submittedBy: 'integration',
      maxAttempts: 2,
    })
    await enqueueJob({
      id: deadId,
      type: deadType,
      priority: JobPriority.NORMAL,
      payload: {},
      submittedBy: 'integration',
      maxAttempts: 1,
    })
    launchWorker('retry-worker')

    const settled = await waitFor(
      () => prisma.$queryRaw<{ id: string; status: string; current_attempt: number }[]>`
        SELECT id, status, current_attempt FROM jobs WHERE id = ANY(${[retryId, deadId]}::text[])
      `,
      rows => rows.length === 2 && rows.every(row => ['COMPLETED', 'FAILED'].includes(row.status)),
      'retry and exhausted jobs to settle',
    )
    expect(settled.find(row => row.id === retryId)).toMatchObject({ status: 'COMPLETED', current_attempt: 2 })
    expect(settled.find(row => row.id === deadId)).toMatchObject({ status: 'FAILED', current_attempt: 1 })
    expect(retryCalls).toBe(2)
    expect(deadCalls).toBe(1)
  })

  it('persists exhausted attempts, restricts DLQ access, and replays idempotently after Redis loss', async () => {
    const type = `dead-letter-${randomUUID()}`
    const ownerId = `dlq-owner-${randomUUID()}`
    const otherUserId = `dlq-other-${randomUUID()}`
    let calls = 0
    registerJobHandler(type, async () => {
      calls++
      if (calls <= 2) throw new Error('permanent integration failure')
      return { replayed: true }
    })
    const jobId = `dead-letter-job-${randomUUID()}`
    await enqueueJob({
      id: jobId,
      type,
      priority: JobPriority.NORMAL,
      payload: { retained: 'original-payload' },
      submittedBy: ownerId,
      maxAttempts: 2,
    })

    launchWorker('dead-letter-worker', 1)
    await waitFor(
      () => prisma.$queryRaw<{ status: string }[]>`SELECT status FROM jobs WHERE id = ${jobId}`,
      rows => rows[0]?.status === 'FAILED',
      'job exhaustion',
    )
    const failedAttempts = await prisma.$queryRaw<{
      attempt_number: number
      status: string
      error_message: string | null
    }[]>`
      SELECT attempt_number, status, error_message FROM job_attempts
      WHERE job_id = ${jobId} ORDER BY attempt_number
    `
    expect(failedAttempts.map(attempt => attempt.status)).toEqual(['RETRYING', 'FAILED'])
    expect(failedAttempts[1].error_message).toBe('permanent integration failure')

    const deadLetters = await listDeadLetters(ownerId, 20, 0)
    expect(deadLetters).toHaveLength(1)
    expect(deadLetters[0].job_id).toBe(jobId)
    expect(deadLetters[0].payload).toEqual({ retained: 'original-payload' })
    expect(await listDeadLetters(otherUserId, 20, 0)).toHaveLength(0)
    expect(await getDeadLetter(otherUserId, deadLetters[0].id)).toBeNull()
    expect((await getDeadLetter(ownerId, deadLetters[0].id))?.attempts).toHaveLength(2)

    await getRedisClient().flushDb()
    const replayKey = `replay-${randomUUID()}`
    const replay = await replayDeadLetter(ownerId, deadLetters[0].id, replayKey)
    expect(replay).toMatchObject({ kind: 'replayed', duplicateRequest: false })
    if (replay.kind !== 'replayed') throw new Error('Expected dead-letter replay to be accepted')
    expect(replay.jobId).not.toBe(jobId)
    expect(await replayDeadLetter(ownerId, deadLetters[0].id, replayKey)).toEqual({
      kind: 'replayed',
      jobId: replay.jobId,
      duplicateRequest: true,
    })
    expect(await replayDeadLetter(otherUserId, deadLetters[0].id, `other-${randomUUID()}`)).toEqual({
      kind: 'not-found',
    })

    launchWorker('dead-letter-replay-worker', 1)
    const replayed = await waitFor(
      () => prisma.$queryRaw<{ status: string; result: { replayed: boolean } | null }[]>`
        SELECT status, result FROM jobs WHERE id = ${replay.jobId}
      `,
      rows => rows[0]?.status === 'COMPLETED',
      'replayed job completion',
    )
    expect(replayed[0].result).toEqual({ replayed: true })

    const replayHistory = await prisma.$queryRaw<{ attempt_number: number; status: string }[]>`
      SELECT attempt_number, status FROM job_attempts
      WHERE job_id = ${replay.jobId} ORDER BY attempt_number
    `
    expect(replayHistory.map(attempt => attempt.status)).toEqual(['COMPLETED'])
    const originalJob = await prisma.$queryRaw<{ status: string }[]>`
      SELECT status FROM jobs WHERE id = ${jobId}
    `
    expect(originalJob[0].status).toBe('FAILED')
    const replayAudit = await prisma.$queryRaw<{ count: bigint }[]>`
      SELECT COUNT(*) AS count FROM dead_letter_replays
      WHERE dead_letter_id = ${deadLetters[0].id}
    `
    expect(Number(replayAudit[0].count)).toBe(1)
  })

  it('recovers persisted workflow work after Redis scheduling state is lost', async () => {
    const handler = `restart-${randomUUID()}`
    registerJobHandler(handler, async () => ({ recovered: true }))
    const definition = WorkflowDefinitionSchema.parse({
      name: 'recovered workflow',
      tasks: [{ id: 'root', title: 'Root', handler }],
    })
    const workflowId = await createWorkflow(definition)
    const { executionId } = await startWorkflowExecution(workflowId, definition, 'integration-user')
    await getRedisClient().flushDb()

    const recovery = await recoverStalledJobs()
    expect(recovery.stats.waiting).toBeGreaterThan(0)
    launchWorker('restart-recovery-worker')

    const history = await waitFor(
      () => getWorkflowExecutionHistory(workflowId) as Promise<{ id: string; status: string }[]>,
      rows => rows[0]?.id === executionId && rows[0]?.status === 'COMPLETED',
      'persisted workflow to complete after Redis recovery',
    )
    expect(history[0].status).toBe('COMPLETED')
  })

  it('runs dependent workflow tasks with real handlers, persisted outputs, and failure propagation', async () => {
    const producer = `producer-${randomUUID()}`
    const consumer = `consumer-${randomUUID()}`
    const failure = `failure-${randomUUID()}`
    let active = 0
    let peakActive = 0
    let consumedDependency: unknown
    const executionOrder: string[] = []
    let producerStarted!: () => void
    const producerHasStarted = new Promise<void>(resolve => { producerStarted = resolve })

    registerJobHandler(producer, async () => {
      active++
      peakActive = Math.max(peakActive, active)
      producerStarted()
      await new Promise(resolve => setTimeout(resolve, 100))
      executionOrder.push('producer-complete')
      active--
      return { value: 'produced' }
    })
    registerJobHandler(consumer, async job => {
      executionOrder.push('consumer-start')
      consumedDependency = job.payload.dependencies.artifact
      return { consumed: true }
    })
    registerJobHandler(failure, async () => {
      await producerHasStarted
      active++
      peakActive = Math.max(peakActive, active)
      active--
      throw new Error('expected integration task failure')
    })

    const definition = WorkflowDefinitionSchema.parse({
      name: 'integration DAG',
      tasks: [
        { id: 'produce', title: 'Produce', handler: producer, outputKey: 'artifact' },
        { id: 'fail', title: 'Fail', handler: failure, maxAttempts: 1 },
        { id: 'consume', title: 'Consume', handler: consumer, dependsOn: ['produce'] },
        { id: 'blocked', title: 'Blocked', handler: consumer, dependsOn: ['fail'] },
      ],
      execution: { maxConcurrent: 2, stopOnFailure: false, continueOnFailure: false },
    })
    const workflowId = await createWorkflow(definition)
    const { executionId } = await startWorkflowExecution(workflowId, definition, 'integration-user')
    launchWorker('workflow-worker-a', 2)
    launchWorker('workflow-worker-b', 2)

    const history = await waitFor(
      () => getWorkflowExecutionHistory(workflowId) as Promise<{ id: string; status: string; tasks: { taskId: string; status: string; output: Record<string, unknown> | null }[] }[]>,
      rows => rows[0]?.id === executionId && ['FAILED', 'COMPLETED'].includes(rows[0].status),
      'workflow execution to become terminal',
    )
    const tasks = history[0].tasks
    expect(history[0].status).toBe('FAILED')
    expect(tasks.find(task => task.taskId === 'produce')).toMatchObject({
      status: 'COMPLETED',
      output: { value: 'produced' },
    })
    expect(tasks.find(task => task.taskId === 'consume')?.status).toBe('COMPLETED')
    expect(consumedDependency).toEqual({ value: 'produced' })
    expect(executionOrder).toEqual(['producer-complete', 'consumer-start'])
    expect(tasks.find(task => task.taskId === 'fail')?.status).toBe('FAILED')
    expect(tasks.find(task => task.taskId === 'blocked')?.status).toBe('CANCELLED')
    expect(peakActive).toBeGreaterThan(1)
  })

  it('applies stopOnFailure and continueOnFailure to dependent workflow tasks', async () => {
    const stopFailure = `stop-failure-${randomUUID()}`
    const shouldNotRun = `stop-pending-${randomUUID()}`
    const continueFailure = `continue-failure-${randomUUID()}`
    const shouldContinue = `continue-child-${randomUUID()}`
    let stoppedHandlerCalls = 0
    let continuedHandlerCalls = 0
    registerJobHandler(stopFailure, async () => { throw new Error('stop workflow') })
    registerJobHandler(shouldNotRun, async () => {
      stoppedHandlerCalls++
      return {}
    })
    registerJobHandler(continueFailure, async () => { throw new Error('continue workflow') })
    registerJobHandler(shouldContinue, async () => {
      continuedHandlerCalls++
      return { continued: true }
    })

    const stopDefinition = WorkflowDefinitionSchema.parse({
      name: 'stop on failure',
      tasks: [
        { id: 'fail', title: 'Fail', handler: stopFailure, maxAttempts: 1 },
        { id: 'pending', title: 'Pending', handler: shouldNotRun },
      ],
      execution: { maxConcurrent: 1, stopOnFailure: true },
    })
    const continueDefinition = WorkflowDefinitionSchema.parse({
      name: 'continue on failure',
      tasks: [
        { id: 'fail', title: 'Fail', handler: continueFailure, maxAttempts: 1 },
        { id: 'child', title: 'Child', handler: shouldContinue, dependsOn: ['fail'] },
      ],
      execution: { maxConcurrent: 1, continueOnFailure: true },
    })
    const stopWorkflowId = await createWorkflow(stopDefinition)
    const continueWorkflowId = await createWorkflow(continueDefinition)
    const stop = await startWorkflowExecution(stopWorkflowId, stopDefinition, 'integration-user')
    const continuation = await startWorkflowExecution(continueWorkflowId, continueDefinition, 'integration-user')
    launchWorker('failure-policy-worker')

    const terminal = await waitFor(
      () => prisma.$queryRaw<{ id: string; status: string }[]>`
        SELECT id, status FROM workflow_executions
        WHERE id = ANY(${[stop.executionId, continuation.executionId]}::text[])
      `,
      rows => rows.length === 2 && rows.every(row => ['FAILED', 'COMPLETED'].includes(row.status)),
      'workflow failure policies to settle',
    )
    const stopTasks = await prisma.$queryRaw<{ task_id: string; status: string }[]>`
      SELECT task_id, status FROM workflow_execution_tasks
      WHERE execution_id = ${stop.executionId}
    `
    const continueTasks = await prisma.$queryRaw<{ task_id: string; status: string }[]>`
      SELECT task_id, status FROM workflow_execution_tasks
      WHERE execution_id = ${continuation.executionId}
    `
    expect(terminal.find(row => row.id === stop.executionId)?.status).toBe('FAILED')
    expect(stopTasks.find(task => task.task_id === 'pending')?.status).toBe('CANCELLED')
    expect(stoppedHandlerCalls).toBe(0)
    expect(terminal.find(row => row.id === continuation.executionId)?.status).toBe('FAILED')
    expect(continueTasks.find(task => task.task_id === 'child')?.status).toBe('COMPLETED')
    expect(continuedHandlerCalls).toBe(1)
  })

  it('pauses and resumes scheduling without affecting a different execution', async () => {
    const handler = `pause-${randomUUID()}`
    registerJobHandler(handler, async job => ({ taskId: job.payload.workflowTaskId }))
    const definition = WorkflowDefinitionSchema.parse({
      name: 'pause/resume',
      tasks: [
        { id: 'one', title: 'One', handler },
        { id: 'two', title: 'Two', handler },
      ],
      execution: { maxConcurrent: 1 },
    })
    const firstWorkflow = await createWorkflow(definition)
    const secondWorkflow = await createWorkflow(definition)
    const first = await startWorkflowExecution(firstWorkflow, definition, 'integration-user')
    const second = await startWorkflowExecution(secondWorkflow, definition, 'integration-user')

    const initiallyScheduled = await prisma.$queryRaw<{ task_id: string; status: string }[]>`
      SELECT task_id, status FROM workflow_execution_tasks
      WHERE execution_id = ${first.executionId}
    `
    expect(initiallyScheduled.find(task => task.task_id === 'one')?.status).toBe('SCHEDULED')
    expect(initiallyScheduled.find(task => task.task_id === 'two')?.status).toBe('PENDING')
    expect(await pauseWorkflowExecution(first.executionId)).toBe(true)
    expect(await cancelWorkflowExecution(second.executionId)).toBe(true)
    launchWorker('pause-worker')

    await waitFor(
      () => prisma.$queryRaw<{ task_id: string; status: string }[]>`
        SELECT task_id, status FROM workflow_execution_tasks
        WHERE execution_id = ${first.executionId} ORDER BY task_id
      `,
      tasks => tasks.find(task => task.task_id === 'one')?.status === 'COMPLETED',
      'first task to finish while workflow is paused',
    )
    const pausedTasks = await prisma.$queryRaw<{ task_id: string; status: string }[]>`
      SELECT task_id, status FROM workflow_execution_tasks
      WHERE execution_id = ${first.executionId}
    `
    expect(pausedTasks.find(task => task.task_id === 'two')?.status).toBe('PENDING')
    expect(await resumeWorkflowExecution(first.executionId, 'integration-user')).toBe(true)

    const status = await waitFor(
      () => prisma.$queryRaw<{ status: string }[]>`
        SELECT status FROM workflow_executions WHERE id = ${first.executionId}
      `,
      rows => rows[0]?.status === 'COMPLETED',
      'resumed workflow to complete',
    )
    const cancelled = await prisma.$queryRaw<{ status: string }[]>`
      SELECT status FROM workflow_executions WHERE id = ${second.executionId}
    `
    expect(status[0].status).toBe('COMPLETED')
    expect(cancelled[0].status).toBe('CANCELLED')
  })
})
