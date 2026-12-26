import { z } from 'zod'

/**
 * Workflow execution statuses
 */
export const WorkflowStatus = {
  DRAFT: 'DRAFT' as const,
  PENDING: 'PENDING' as const,
  RUNNING: 'RUNNING' as const,
  COMPLETED: 'COMPLETED' as const,
  FAILED: 'FAILED' as const,
  CANCELLED: 'CANCELLED' as const,
  PAUSED: 'PAUSED' as const,
} as const

export type WorkflowStatus = typeof WorkflowStatus[keyof typeof WorkflowStatus]

/**
 * Task statuses within a workflow
 */
export const TaskStatus = {
  PENDING: 'PENDING' as const,
  IN_PROGRESS: 'IN_PROGRESS' as const,
  COMPLETED: 'COMPLETED' as const,
  FAILED: 'FAILED' as const,
  CANCELLED: 'CANCELLED' as const,
} as const

export type TaskStatus = typeof TaskStatus[keyof typeof TaskStatus]

/**
 * Workflow task definition - defines a single task in a workflow DAG
 */
export const WorkflowTaskDefinitionSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string().optional(),
  type: z.enum(['sequential', 'parallel']).default('sequential'),
  /** Dependencies - task IDs that must complete before this task can run */
  dependsOn: z.array(z.string()).optional(),
  /** Function or handler to execute for this task */
  handler: z.string(),
  /** Input data to pass to the handler */
  input: z.record(z.string(), z.any()).optional(),
  /** Output key to store in workflow context after completion */
  outputKey: z.string().optional(),
  /** Whether the task can run in parallel with siblings */
  parallel: z.boolean().default(false),
  /** Timeout in milliseconds for task execution */
  timeout: z.number().optional(),
  /** Maximum number of retry attempts */
  maxAttempts: z.number().default(3),
})

export type WorkflowTaskDefinition = z.infer<typeof WorkflowTaskDefinitionSchema>

/**
 * Complete workflow definition JSON schema
 * Defines the DAG structure, tasks, and execution configuration
 */
export const WorkflowDefinitionSchema = z.object({
  name: z.string(),
  description: z.string().optional(),
  tasks: z.array(WorkflowTaskDefinitionSchema).min(1),
  /** Optional: initial task to start from */
  initialTask: z.string().optional(),
  /** Execution configuration */
  execution: z.object({
    /** Maximum concurrent tasks allowed */
    maxConcurrent: z.number().default(4),
    /** Whether to stop on first task failure */
    stopOnFailure: z.boolean().default(false),
    /** Whether to continue independent branches on failure */
    continueOnFailure: z.boolean().default(false),
    /** Timeout for entire workflow in milliseconds */
    timeout: z.number().optional(),
  }).optional(),
  /** Metadata */
  metadata: z.object({
    createdBy: z.string(),
    tags: z.array(z.string()).optional(),
  }).optional(),
})

export type WorkflowDefinition = z.infer<typeof WorkflowDefinitionSchema>

/**
 * API request/response schemas
 */

/**
 * Workflow creation request
 * Uses Zod schema for validated API requests
 * projectId is required
 */
export const CreateWorkflowSchema = z.object({
  name: z.string().min(1).max(200),
  description: z.string().optional(),
  definition: WorkflowDefinitionSchema,
  projectId: z.string().min(1),
  initialTask: z.string().optional(),
})

export type CreateWorkflow = z.infer<typeof CreateWorkflowSchema>

/**
 * Workflow creation response
 */
export const CreatedWorkflowSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().optional(),
  status: WorkflowStatus,
  definition: WorkflowDefinitionSchema,
  projectId: z.string(),
  createdAt: z.date(),
  updatedAt: z.date(),
})

export type CreatedWorkflow = z.infer<typeof CreatedWorkflowSchema>

/**
 * Workflow task execution result
 */
export const WorkflowTaskResultSchema = z.object({
  taskId: z.string(),
  status: TaskStatus,
  output: z.record(z.string(), z.any()).optional(),
  error: z.string().optional(),
  startedAt: z.date().optional(),
  completedAt: z.date().optional(),
})

export type WorkflowTaskResult = z.infer<typeof WorkflowTaskResultSchema>

/**
 * Workflow execution summary
 */
export const WorkflowExecutionSchema = z.object({
  workflowId: z.string(),
  status: WorkflowStatus,
  currentTask: z.string().optional(),
  completedTasks: z.array(z.string()).optional(),
  failedTasks: z.array(z.string()).optional(),
  totalTasks: z.number().default(0),
  completedCount: z.number().default(0),
  failedCount: z.number().default(0),
  startedAt: z.date().optional(),
  completedAt: z.date().optional(),
})

export type WorkflowExecution = z.infer<typeof WorkflowExecutionSchema>

/**
 * API response envelope for workflow operations
 */
export const WorkflowApiResponseSchema = z.object({
  success: z.boolean(),
  data: z.any().optional(),
  error: z.string().optional(),
  meta: z.object({
    total: z.number(),
    page: z.number(),
    limit: z.number(),
  }).optional(),
})

export type WorkflowApiResponse = z.infer<typeof WorkflowApiResponseSchema>