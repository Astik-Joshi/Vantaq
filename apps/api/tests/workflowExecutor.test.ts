import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  queryRaw: vi.fn(),
  executeRaw: vi.fn(),
  transaction: vi.fn(),
  enqueueJob: vi.fn(),
}))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    $queryRaw: mocks.queryRaw,
    $executeRaw: mocks.executeRaw,
    $transaction: mocks.transaction,
  },
}))

vi.mock('@/jobs/queueCoordinator', () => ({
  enqueueJob: mocks.enqueueJob,
}))

import {
  advanceWorkflowExecution,
  canTaskExecute,
  createWorkflowExecution,
  executeTaskAsJob,
  getReadyTasks,
  getWorkflowExecutionTasks,
  runWorkflowExecution,
  startWorkflowExecution,
} from '@/workflows/workflowExecutor'
import { WorkflowDefinitionSchema } from '@/workflows/workflowTypes'

function definition(tasks: unknown[], execution = {}) {
  return WorkflowDefinitionSchema.parse({ name: 'test workflow', tasks, execution })
}

describe('persisted workflow scheduler', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.enqueueJob.mockResolvedValue(true)
    mocks.executeRaw.mockResolvedValue(1)
    mocks.transaction.mockImplementation(async (callback: (tx: { $executeRaw: typeof mocks.executeRaw }) => unknown) =>
      callback({ $executeRaw: mocks.executeRaw }),
    )
  })

  it('creates a pending execution context and identifies a root task', () => {
    const workflow = definition([
      { id: 'root', title: 'Root', handler: 'root-handler' },
      { id: 'child', title: 'Child', handler: 'child-handler', dependsOn: ['root'] },
    ])
    const execution = createWorkflowExecution('workflow-1', workflow)

    expect(execution.status).toBe('PENDING')
    expect(execution.initialTask).toBe('root')
    expect(execution.context.outputs).toBeInstanceOf(Map)
    expect(execution.context.completed).toBeInstanceOf(Set)
  })

  it('queues only ready root tasks after persisting the execution and task records', async () => {
    const workflow = definition([
      { id: 'root-a', title: 'Root A', handler: 'handler-a' },
      { id: 'root-b', title: 'Root B', handler: 'handler-b' },
      { id: 'child', title: 'Child', handler: 'handler-c', dependsOn: ['root-a'] },
    ])
    mocks.queryRaw
      .mockResolvedValueOnce([{
        id: 'execution-1',
        workflow_id: 'workflow-1',
        status: 'RUNNING',
        definition: workflow,
      }])
      .mockResolvedValueOnce([
        { task_id: 'root-a', job_id: null, status: 'PENDING', output: null, error: null },
        { task_id: 'root-b', job_id: null, status: 'PENDING', output: null, error: null },
        { task_id: 'child', job_id: null, status: 'PENDING', output: null, error: null },
      ])
      .mockResolvedValueOnce([])

    const result = await startWorkflowExecution('workflow-1', workflow, 'test-user')

    expect(result.status).toBe('RUNNING')
    expect(mocks.transaction).toHaveBeenCalledOnce()
    expect(mocks.executeRaw).toHaveBeenCalledTimes(6)
    expect(mocks.enqueueJob).toHaveBeenCalledTimes(2)
    expect(mocks.enqueueJob.mock.calls.map(([job]) => job.payload.workflowTaskId)).toEqual([
      'root-a',
      'root-b',
    ])
    expect(mocks.transaction.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.enqueueJob.mock.invocationCallOrder[0],
    )
  })

  it('passes persisted dependency outputs to a newly-ready task', async () => {
    const workflow = definition([
      { id: 'producer', title: 'Producer', handler: 'producer-handler', outputKey: 'artifact' },
      { id: 'consumer', title: 'Consumer', handler: 'consumer-handler', dependsOn: ['producer'] },
    ])
    mocks.queryRaw
      .mockResolvedValueOnce([{
        id: 'execution-1',
        workflow_id: 'workflow-1',
        status: 'RUNNING',
        definition: workflow,
      }])
      .mockResolvedValueOnce([
        {
          task_id: 'producer',
          job_id: 'job-producer',
          status: 'COMPLETED',
          output: { value: 'persisted-output' },
          error: null,
        },
        { task_id: 'consumer', job_id: null, status: 'PENDING', output: null, error: null },
      ])
      .mockResolvedValueOnce([])

    await advanceWorkflowExecution('execution-1')

    expect(mocks.enqueueJob).toHaveBeenCalledOnce()
    expect(mocks.enqueueJob.mock.calls[0][0].payload.taskInput.dependencies).toEqual({
      artifact: { value: 'persisted-output' },
    })
  })

  it('cancels a dependent task after failure when continueOnFailure is disabled', async () => {
    const workflow = definition([
      { id: 'failed', title: 'Failed', handler: 'failed-handler' },
      { id: 'blocked', title: 'Blocked', handler: 'blocked-handler', dependsOn: ['failed'] },
    ])
    mocks.queryRaw
      .mockResolvedValueOnce([{
        id: 'execution-1',
        workflow_id: 'workflow-1',
        status: 'RUNNING',
        definition: workflow,
      }])
      .mockResolvedValueOnce([
        { task_id: 'failed', job_id: 'job-failed', status: 'FAILED', output: null, error: 'handler failed' },
        { task_id: 'blocked', job_id: null, status: 'PENDING', output: null, error: null },
      ])
      .mockResolvedValueOnce([])

    await advanceWorkflowExecution('execution-1')

    expect(mocks.enqueueJob).not.toHaveBeenCalled()
    expect(mocks.executeRaw.mock.calls.some(([strings]) =>
      Array.from(strings as TemplateStringsArray).join('').includes("status = 'CANCELLED'"),
    )).toBe(true)
  })

  it('re-enqueues a persisted scheduled task whose queue job is missing', async () => {
    const workflow = definition([
      { id: 'root', title: 'Root', handler: 'root-handler' },
    ])
    mocks.queryRaw
      .mockResolvedValueOnce([{
        id: 'execution-1',
        workflow_id: 'workflow-1',
        status: 'RUNNING',
        definition: workflow,
      }])
      .mockResolvedValueOnce([
        { task_id: 'root', job_id: 'job-root', status: 'SCHEDULED', output: null, error: null },
      ])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { task_id: 'root', job_id: 'job-root', status: 'SCHEDULED', output: null, error: null },
      ])

    await advanceWorkflowExecution('execution-1')

    expect(mocks.enqueueJob).toHaveBeenCalledOnce()
    expect(mocks.enqueueJob.mock.calls[0][0].id).toBe('job-root')
  })

  it('cancels already-scheduled pending queue jobs after stopOnFailure', async () => {
    const workflow = definition([
      { id: 'failed', title: 'Failed', handler: 'failed-handler' },
      { id: 'scheduled', title: 'Scheduled', handler: 'scheduled-handler' },
    ], { stopOnFailure: true })
    mocks.queryRaw
      .mockResolvedValueOnce([{
        id: 'execution-1',
        workflow_id: 'workflow-1',
        status: 'RUNNING',
        definition: workflow,
      }])
      .mockResolvedValueOnce([
        { task_id: 'failed', job_id: 'job-failed', status: 'FAILED', output: null, error: 'failed' },
        { task_id: 'scheduled', job_id: 'job-scheduled', status: 'SCHEDULED', output: null, error: null },
      ])
      .mockResolvedValueOnce([{ status: 'WAITING', result: null, error_message: null }])
      .mockResolvedValueOnce([
        { task_id: 'failed', job_id: 'job-failed', status: 'FAILED', output: null, error: 'failed' },
        { task_id: 'scheduled', job_id: 'job-scheduled', status: 'CANCELLED', output: null, error: null },
      ])

    await advanceWorkflowExecution('execution-1')

    expect(mocks.executeRaw.mock.calls.some(([strings, jobId]) =>
      Array.from(strings as TemplateStringsArray).join('').includes("UPDATE jobs SET status = 'CANCELLED'") &&
      jobId === 'job-scheduled',
    )).toBe(true)
    expect(mocks.enqueueJob).not.toHaveBeenCalled()
  })

  it('persists and queues a workflow task through the compatibility helper', async () => {
    const workflow = definition([
      { id: 'root', title: 'Root', handler: 'root-handler', input: { value: 3 } },
    ])
    const context = {
      outputs: new Map<string, unknown>([['prior', { value: 1 }]]),
      results: new Map(),
      completed: new Set<string>(),
      failed: new Set<string>(),
      errors: new Map<string, string>(),
    }

    const result = await executeTaskAsJob(workflow.tasks[0], context, 'execution-1')

    expect(result.success).toBe(true)
    expect(context.results.get('root')).toEqual({ status: 'SCHEDULED' })
    expect(mocks.enqueueJob.mock.calls[0][0].payload.taskInput).toEqual({
      value: 3,
      dependencies: { prior: { value: 1 } },
    })
  })

  it('returns a durable queued execution snapshot without simulating task completion', async () => {
    const workflow = definition([
      { id: 'root', title: 'Root', handler: 'root-handler' },
      { id: 'child', title: 'Child', handler: 'child-handler', dependsOn: ['root'] },
    ])
    const execution = {
      id: 'execution-2',
      workflow_id: 'workflow-2',
      status: 'RUNNING',
      definition: workflow,
    }
    const initialTasks = [
      { task_id: 'root', job_id: null, status: 'PENDING', output: null, error: null },
      { task_id: 'child', job_id: null, status: 'PENDING', output: null, error: null },
    ]
    const scheduledTasks = [
      { task_id: 'root', job_id: 'wf-execution-2-root', status: 'SCHEDULED', output: null, error: null },
      { task_id: 'child', job_id: null, status: 'PENDING', output: null, error: null },
    ]
    mocks.queryRaw
      .mockResolvedValueOnce([execution])
      .mockResolvedValueOnce(initialTasks)
      .mockResolvedValueOnce(scheduledTasks)
      .mockResolvedValueOnce(scheduledTasks)

    const result = await runWorkflowExecution('execution-2', 'workflow-2', workflow)

    expect(result.status).toBe('RUNNING')
    expect(result.completedCount).toBe(0)
    expect(result.totalTasks).toBe(2)
    expect(mocks.enqueueJob).toHaveBeenCalledOnce()
  })

  it('returns persisted task records for a workflow', async () => {
    const taskRecords = [{
      executionId: 'execution-1',
      executionStatus: 'COMPLETED',
      taskId: 'root',
      jobId: 'job-root',
      status: 'COMPLETED',
      output: { value: 4 },
    }]
    mocks.queryRaw.mockResolvedValueOnce(taskRecords)

    await expect(getWorkflowExecutionTasks('workflow-1')).resolves.toEqual(taskRecords)
  })

  it('rejects duplicate and cyclic workflow task dependencies', async () => {
    const duplicateTasks = definition([
      { id: 'same', title: 'First', handler: 'first-handler' },
      { id: 'same', title: 'Duplicate', handler: 'duplicate-handler' },
    ])
    const cyclicTasks = definition([
      { id: 'a', title: 'A', handler: 'a-handler', dependsOn: ['b'] },
      { id: 'b', title: 'B', handler: 'b-handler', dependsOn: ['a'] },
    ])

    await expect(startWorkflowExecution('workflow-1', duplicateTasks, 'test-user'))
      .rejects.toThrow('Workflow task IDs must be unique')
    await expect(startWorkflowExecution('workflow-1', cyclicTasks, 'test-user'))
      .rejects.toThrow('Workflow definition contains a dependency cycle')
    expect(mocks.transaction).not.toHaveBeenCalled()
  })

  it('evaluates ready-task sets against completion and failure policy', () => {
    const tasks = WorkflowDefinitionSchema.parse({
      name: 'ready tasks',
      tasks: [
        { id: 'root', title: 'Root', handler: 'root-handler' },
        { id: 'child', title: 'Child', handler: 'child-handler', dependsOn: ['root'] },
      ],
    }).tasks

    expect(canTaskExecute(tasks[1], new Set(), new Set())).toBe(false)
    expect(getReadyTasks(tasks, new Set(), new Set()).map(task => task.id)).toEqual(['root'])
    expect(canTaskExecute(tasks[1], new Set(), new Set(['root']), true)).toBe(true)
  })
})
