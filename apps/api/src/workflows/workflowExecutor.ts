import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { JobPriority } from '../jobs/jobTypes'
import { enqueueJob } from '../jobs/queueCoordinator'
import { prisma } from '../lib/prisma'
import {
  WorkflowDefinitionSchema,
  WorkflowStatus,
  WorkflowTaskDefinitionSchema,
} from './workflowTypes'

export interface WorkflowContext {
  outputs: Map<string, unknown>
  results: Map<string, { status: string; output?: Record<string, unknown>; error?: string }>
  completed: Set<string>
  failed: Set<string>
  errors: Map<string, string>
}

type WorkflowDefinition = z.infer<typeof WorkflowDefinitionSchema>
type WorkflowTask = z.infer<typeof WorkflowTaskDefinitionSchema>

interface ExecutionRow {
  id: string
  workflow_id: string
  status: string
  definition: WorkflowDefinition
}

interface ExecutionTaskRow {
  task_id: string
  job_id: string | null
  status: string
  output: Record<string, unknown> | null
  error: string | null
}

interface JobRow {
  status: string
  result: Record<string, unknown> | null
  error_message: string | null
}

function emptyContext(): WorkflowContext {
  return {
    outputs: new Map(),
    results: new Map(),
    completed: new Set(),
    failed: new Set(),
    errors: new Map(),
  }
}

export function createWorkflowExecution(workflowId: string, definition: WorkflowDefinition) {
  const initialTask = definition.initialTask || getInitialTask(definition)
  return { executionId: randomUUID(), workflowId, status: WorkflowStatus.PENDING, initialTask, context: emptyContext() }
}

function getInitialTask(definition: WorkflowDefinition): string | null {
  return definition.tasks.find(task => !task.dependsOn?.length)?.id ?? null
}

function validateDefinition(definition: WorkflowDefinition): void {
  const ids = new Set(definition.tasks.map(task => task.id))
  if (ids.size !== definition.tasks.length) throw new Error('Workflow task IDs must be unique')
  if (definition.initialTask && !ids.has(definition.initialTask)) throw new Error('initialTask does not exist')
  for (const task of definition.tasks) {
    for (const dependency of task.dependsOn ?? []) {
      if (!ids.has(dependency)) throw new Error(`Task ${task.id} depends on unknown task ${dependency}`)
      if (dependency === task.id) throw new Error(`Task ${task.id} cannot depend on itself`)
    }
  }

  const visiting = new Set<string>()
  const visited = new Set<string>()
  const dependencies = new Map(definition.tasks.map(task => [task.id, task.dependsOn ?? []]))
  function visit(taskId: string): void {
    if (visiting.has(taskId)) throw new Error('Workflow definition contains a dependency cycle')
    if (visited.has(taskId)) return
    visiting.add(taskId)
    for (const dependency of dependencies.get(taskId) ?? []) visit(dependency)
    visiting.delete(taskId)
    visited.add(taskId)
  }
  for (const task of definition.tasks) visit(task.id)
}

export async function startWorkflowExecution(
  workflowId: string,
  definition: WorkflowDefinition,
  submittedBy: string,
): Promise<{ executionId: string; status: string }> {
  validateDefinition(definition)
  const executionId = randomUUID()
  await prisma.$transaction(async transaction => {
    await transaction.$executeRaw`
      INSERT INTO workflow_executions (id, workflow_id, status, definition, started_at)
      VALUES (${executionId}, ${workflowId}, 'RUNNING', ${JSON.stringify(definition)}::jsonb, NOW())
    `
    for (const task of definition.tasks) {
      await transaction.$executeRaw`
        INSERT INTO workflow_execution_tasks (execution_id, task_id, status)
        VALUES (${executionId}, ${task.id}, 'PENDING')
      `
    }
  })
  await advanceWorkflowExecution(executionId, submittedBy)
  return { executionId, status: WorkflowStatus.RUNNING }
}

export async function advanceWorkflowExecution(
  executionId?: string,
  submittedBy = 'workflow',
): Promise<void> {
  const executions = executionId
    ? await prisma.$queryRaw<ExecutionRow[]>`
      SELECT id, workflow_id, status, definition
      FROM workflow_executions WHERE id = ${executionId}
    `
    : await prisma.$queryRaw<ExecutionRow[]>`
      SELECT id, workflow_id, status, definition
      FROM workflow_executions WHERE status IN ('RUNNING', 'PAUSED')
      ORDER BY created_at
      LIMIT 100
    `

  for (const execution of executions) {
    if (execution.status !== WorkflowStatus.RUNNING && execution.status !== WorkflowStatus.PAUSED) continue
    await advanceOneExecution(execution, submittedBy)
  }
}

async function advanceOneExecution(execution: ExecutionRow, submittedBy: string): Promise<void> {
  const definition = WorkflowDefinitionSchema.parse(execution.definition)
  validateDefinition(definition)
  const taskRows = await prisma.$queryRaw<ExecutionTaskRow[]>`
    SELECT task_id, job_id, status, output, error
    FROM workflow_execution_tasks WHERE execution_id = ${execution.id}
  `
  const taskState = new Map(taskRows.map(row => [row.task_id, row]))
  const definitions = new Map(definition.tasks.map(task => [task.id, task]))

  for (const row of taskRows) {
    if (!row.job_id || !['SCHEDULED', 'RUNNING'].includes(row.status)) continue
    const jobs = await prisma.$queryRaw<JobRow[]>`
      SELECT status, result, error_message FROM jobs WHERE id = ${row.job_id}
    `
    const job = jobs[0]
    if (!job) {
      await scheduleTask(execution, row, definitions.get(row.task_id), taskState, definition, submittedBy)
      continue
    }
    if (job.status === 'COMPLETED') {
      const output = job.result ?? {}
      await prisma.$executeRaw`
        UPDATE workflow_execution_tasks
        SET status = 'COMPLETED', output = ${JSON.stringify(output)}::jsonb, completed_at = NOW(), updated_at = NOW()
        WHERE execution_id = ${execution.id} AND task_id = ${row.task_id}
          AND status IN ('SCHEDULED', 'RUNNING')
      `
      row.status = 'COMPLETED'
      row.output = output
    } else if (job.status === 'FAILED' || job.status === 'CANCELLED') {
      const error = job.error_message ?? `Task job ${job.status.toLowerCase()}`
      await prisma.$executeRaw`
        UPDATE workflow_execution_tasks
        SET status = ${job.status}, error = ${job.status === 'FAILED' ? error : null},
            completed_at = NOW(), updated_at = NOW()
        WHERE execution_id = ${execution.id} AND task_id = ${row.task_id}
          AND status IN ('SCHEDULED', 'RUNNING')
      `
      row.status = job.status
      row.error = job.status === 'FAILED' ? error : null
    } else if (job.status === 'ACTIVE' && row.status !== 'RUNNING') {
      await prisma.$executeRaw`
        UPDATE workflow_execution_tasks SET status = 'RUNNING', started_at = COALESCE(started_at, NOW()), updated_at = NOW()
        WHERE execution_id = ${execution.id} AND task_id = ${row.task_id} AND status = 'SCHEDULED'
      `
      row.status = 'RUNNING'
    }
  }

  const hasFailed = taskRows.some(row => row.status === 'FAILED')
  if (hasFailed && definition.execution?.stopOnFailure) {
    await cancelPendingTasks(execution.id, taskRows)
  } else if (execution.status === WorkflowStatus.RUNNING) {
    const liveCount = taskRows.filter(row => row.status === 'SCHEDULED' || row.status === 'RUNNING').length
    const limit = definition.execution?.maxConcurrent ?? 4
    const availableSlots = Math.max(0, limit - liveCount)
    let scheduled = 0

    for (const task of definition.tasks) {
      if (scheduled >= availableSlots) break
      const row = taskState.get(task.id)
      if (!row || row.status !== 'PENDING') continue
      const dependencies = (task.dependsOn ?? []).map(id => taskState.get(id))
      const allTerminal = dependencies.every(dep => dep && ['COMPLETED', 'FAILED', 'CANCELLED'].includes(dep.status))
      const dependenciesSucceeded = dependencies.every(dep => dep?.status === 'COMPLETED')
      const mayContinueAfterFailure = definition.execution?.continueOnFailure ?? false
      if (!allTerminal) continue
      if (dependencies.some(dep => dep?.status === 'CANCELLED') ||
        (!dependenciesSucceeded && !mayContinueAfterFailure)) {
        await markTaskCancelled(execution.id, task.id)
        row.status = 'CANCELLED'
        continue
      }
      const didSchedule = await scheduleTask(execution, row, task, taskState, definition, submittedBy)
      if (didSchedule) {
        scheduled++
        row.status = 'SCHEDULED'
      }
    }
  }

  const refreshed = await prisma.$queryRaw<ExecutionTaskRow[]>`
    SELECT task_id, job_id, status, output, error
    FROM workflow_execution_tasks WHERE execution_id = ${execution.id}
  `
  if (refreshed.length === 0 || !refreshed.every(row => ['COMPLETED', 'FAILED', 'CANCELLED'].includes(row.status))) return

  const finalStatus = refreshed.some(row => row.status === 'FAILED') ? 'FAILED' : 'COMPLETED'
  await prisma.$executeRaw`
    UPDATE workflow_executions
    SET status = ${finalStatus}, completed_at = NOW(), updated_at = NOW()
    WHERE id = ${execution.id} AND status = 'RUNNING'
  `
}

async function scheduleTask(
  execution: ExecutionRow,
  row: ExecutionTaskRow,
  task: WorkflowTask | undefined,
  taskState: Map<string, ExecutionTaskRow>,
  definition: WorkflowDefinition,
  submittedBy: string,
): Promise<boolean> {
  if (!task) return false
  const jobId = row.job_id ?? `wf-${execution.id}-${task.id}`
  if (!row.job_id) {
    const reserved = await prisma.$executeRaw`
      UPDATE workflow_execution_tasks SET status = 'SCHEDULED', job_id = ${jobId}, updated_at = NOW()
      WHERE execution_id = ${execution.id} AND task_id = ${task.id} AND status = 'PENDING'
    `
    if (!reserved) return false
  }
  const taskDefinitions = new Map(definition.tasks.map(item => [item.id, item]))
  const dependencies = Object.fromEntries((task.dependsOn ?? []).map(id => {
    const dependency = taskDefinitions.get(id)
    return [dependency?.outputKey ?? id, taskState.get(id)?.output ?? null]
  }))
  const taskInput = { ...(task.input ?? {}), dependencies }
  const enqueued = await enqueueJob({
    id: jobId,
    type: 'workflow-task',
    priority: JobPriority.NORMAL,
    payload: {
      workflowExecutionId: execution.id,
      workflowTaskId: task.id,
      taskHandler: task.handler,
      taskInput,
    },
    idempotencyKey: `workflow:${execution.id}:${task.id}`,
    submittedBy,
    maxAttempts: task.maxAttempts,
  })
  return enqueued
}

async function markTaskCancelled(executionId: string, taskId: string): Promise<void> {
  await prisma.$executeRaw`
    UPDATE workflow_execution_tasks SET status = 'CANCELLED', completed_at = NOW(), updated_at = NOW()
    WHERE execution_id = ${executionId} AND task_id = ${taskId} AND status = 'PENDING'
  `
}

async function cancelPendingTasks(executionId: string, tasks: ExecutionTaskRow[]): Promise<void> {
  for (const task of tasks) {
    if (task.status === 'PENDING') {
      await markTaskCancelled(executionId, task.task_id)
    } else if (task.status === 'SCHEDULED' && task.job_id) {
      await prisma.$executeRaw`
        UPDATE jobs SET status = 'CANCELLED', completed_at = NOW()
        WHERE id = ${task.job_id} AND status = 'WAITING'
      `
      await prisma.$executeRaw`
        UPDATE workflow_execution_tasks
        SET status = 'CANCELLED', completed_at = NOW(), updated_at = NOW()
        WHERE execution_id = ${executionId} AND task_id = ${task.task_id} AND status = 'SCHEDULED'
      `
      task.status = 'CANCELLED'
    }
  }
}

export async function cancelWorkflowExecution(executionId: string): Promise<boolean> {
  const updated = await prisma.$executeRaw`
    UPDATE workflow_executions SET status = 'CANCELLED', completed_at = NOW(), updated_at = NOW()
    WHERE id = ${executionId} AND status IN ('PENDING', 'RUNNING', 'PAUSED')
  `
  if (!updated) return false
  await prisma.$executeRaw`
    UPDATE jobs SET status = 'CANCELLED', completed_at = NOW()
    WHERE id IN (SELECT job_id FROM workflow_execution_tasks WHERE execution_id = ${executionId})
      AND status IN ('WAITING', 'ACTIVE')
  `
  await prisma.$executeRaw`
    UPDATE workflow_execution_tasks SET status = 'CANCELLED', completed_at = NOW(), updated_at = NOW()
    WHERE execution_id = ${executionId} AND status IN ('PENDING', 'SCHEDULED', 'RUNNING')
  `
  return true
}

export async function pauseWorkflowExecution(executionId: string): Promise<boolean> {
  const updated = await prisma.$executeRaw`
    UPDATE workflow_executions SET status = 'PAUSED', updated_at = NOW()
    WHERE id = ${executionId} AND status = 'RUNNING'
  `
  return Number(updated) > 0
}

export async function resumeWorkflowExecution(executionId: string, submittedBy = 'workflow'): Promise<boolean> {
  const updated = await prisma.$executeRaw`
    UPDATE workflow_executions SET status = 'RUNNING', updated_at = NOW()
    WHERE id = ${executionId} AND status = 'PAUSED'
  `
  if (Number(updated) === 0) return false
  await advanceWorkflowExecution(executionId, submittedBy)
  return true
}

export async function getWorkflowExecutionHistory(workflowId: string) {
  return prisma.$queryRaw`
    SELECT e.id, e.status, e.started_at, e.completed_at, e.created_at,
      COALESCE(json_agg(json_build_object(
        'taskId', t.task_id, 'jobId', t.job_id, 'status', t.status,
        'output', t.output, 'error', t.error, 'startedAt', t.started_at,
        'completedAt', t.completed_at
      ) ORDER BY t.task_id) FILTER (WHERE t.task_id IS NOT NULL), '[]'::json) AS tasks
    FROM workflow_executions e
    LEFT JOIN workflow_execution_tasks t ON t.execution_id = e.id
    WHERE e.workflow_id = ${workflowId}
    GROUP BY e.id
    ORDER BY e.created_at DESC
  `
}

export async function getWorkflowExecutionTasks(workflowId: string) {
  return prisma.$queryRaw`
    SELECT e.id AS "executionId", e.status AS "executionStatus",
      t.task_id AS "taskId", t.job_id AS "jobId", t.status, t.output,
      t.error, t.started_at AS "startedAt", t.completed_at AS "completedAt"
    FROM workflow_executions e
    JOIN workflow_execution_tasks t ON t.execution_id = e.id
    WHERE e.workflow_id = ${workflowId}
      AND e.id = (
        SELECT id FROM workflow_executions WHERE workflow_id = ${workflowId}
        ORDER BY created_at DESC LIMIT 1
      )
    ORDER BY t.task_id
  `
}

export function canTaskExecute(
  task: WorkflowTask,
  completed: Set<string>,
  failed: Set<string>,
  continueOnFailure = false,
): boolean {
  return (task.dependsOn ?? []).every(id => completed.has(id) || (continueOnFailure && failed.has(id)))
}

export function getReadyTasks(
  tasks: WorkflowTask[],
  completed: Set<string>,
  failed: Set<string>,
  continueOnFailure = false,
): WorkflowTask[] {
  return tasks.filter(task => !completed.has(task.id) && !failed.has(task.id) &&
    canTaskExecute(task, completed, failed, continueOnFailure))
}

export async function executeTaskAsJob(
  task: WorkflowTask,
  context: WorkflowContext,
  workflowId: string,
): Promise<{ success: boolean; output?: Record<string, unknown>; error?: string }> {
  const taskInput = {
    ...(task.input ?? {}),
    dependencies: Object.fromEntries(context.outputs),
  }
  const jobId = `wf-${randomUUID()}-${task.id}`
  const enqueued = await enqueueJob({
    id: jobId,
    type: 'workflow-task',
    priority: JobPriority.NORMAL,
    payload: {
      workflowExecutionId: workflowId,
      workflowTaskId: task.id,
      taskHandler: task.handler,
      taskInput,
    },
    idempotencyKey: `workflow:${workflowId}:${task.id}:${jobId}`,
    submittedBy: 'workflow',
    maxAttempts: task.maxAttempts,
  })
  context.results.set(task.id, { status: enqueued ? 'SCHEDULED' : 'PENDING' })
  return enqueued
    ? { success: true, output: { jobId } }
    : { success: false, error: 'Workflow task could not be durably queued' }
}

export async function runWorkflowExecution(
  executionId: string,
  workflowId: string,
  definition: WorkflowDefinition,
  _maxConcurrent?: number,
) {
  validateDefinition(definition)
  await prisma.$transaction(async transaction => {
    await transaction.$executeRaw`
      INSERT INTO workflow_executions (id, workflow_id, status, definition, started_at)
      VALUES (${executionId}, ${workflowId}, 'RUNNING', ${JSON.stringify(definition)}::jsonb, NOW())
    `
    for (const task of definition.tasks) {
      await transaction.$executeRaw`
        INSERT INTO workflow_execution_tasks (execution_id, task_id, status)
        VALUES (${executionId}, ${task.id}, 'PENDING')
      `
    }
  })
  await advanceWorkflowExecution(executionId)
  const tasks = await prisma.$queryRaw<ExecutionTaskRow[]>`
    SELECT task_id, job_id, status, output, error FROM workflow_execution_tasks
    WHERE execution_id = ${executionId}
  `
  return {
    success: true,
    executionId,
    workflowId,
    status: 'RUNNING',
    completedTasks: tasks.filter(task => task.status === 'COMPLETED').map(task => task.task_id),
    failedTasks: tasks.filter(task => task.status === 'FAILED').map(task => task.task_id),
    totalTasks: definition.tasks.length,
    completedCount: tasks.filter(task => task.status === 'COMPLETED').length,
    failedCount: tasks.filter(task => task.status === 'FAILED').length,
    context: emptyContext(),
  }
}
