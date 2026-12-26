export interface WorkflowStatus {
  DRAFT: "DRAFT"
  PENDING: "PENDING"
  RUNNING: "RUNNING"
  COMPLETED: "COMPLETED"
  FAILED: "FAILED"
  CANCELLED: "CANCELLED"
  PAUSED: "PAUSED"
}

export type WorkflowStatusType = keyof WorkflowStatus

export interface TaskStatus {
  PENDING: "PENDING"
  IN_PROGRESS: "IN_PROGRESS"
  COMPLETED: "COMPLETED"
  FAILED: "FAILED"
  CANCELLED: "CANCELLED"
}

export type TaskStatusType = keyof TaskStatus

export interface WorkflowTaskDefinition {
  id: string
  title: string
  description?: string
  type: string
  dependsOn?: string[]
  handler: string
  input?: Record<string, unknown>
  outputKey?: string
  parallel?: boolean
  timeout?: number
  maxAttempts?: number
}

export interface WorkflowExecutionConfig {
  maxConcurrent?: number
  stopOnFailure?: boolean
  continueOnFailure?: boolean
  timeout?: number
}

export interface WorkflowDefinition {
  name: string
  description?: string
  tasks: WorkflowTaskDefinition[]
  initialTask?: string
  execution?: WorkflowExecutionConfig
  metadata?: {
    createdBy: string
    tags?: string[]
  }
}

export interface Workflow {
  id: string
  name: string
  description?: string
  status: WorkflowStatusType
  definition: WorkflowDefinition
  projectId?: string
  createdAt: string
  updatedAt: string
  executionId?: string
  initialTask?: string
}

export interface WorkflowListResponse {
  success: boolean
  data: Workflow[]
  error?: string
}

export interface WorkflowDetailResponse {
  success: boolean
  data: Workflow
  error?: string
}

export interface WorkflowExecutionResult {
  executionId: string
  workflowId: string
  status: string
  completedTasks: string[]
  failedTasks: string[]
  totalTasks: number
  completedCount: number
  failedCount: number
}

export interface WorkflowExecutionResponse {
  success: boolean
  data: WorkflowExecutionResult
  error?: string
}

export interface WorkflowExecutionTask {
  id: string
  workflowId: string
  status: string
  definition?: WorkflowTaskDefinition
  startedAt?: string
  completedAt?: string
  error?: string
  retryCount?: number
}

export interface WorkflowTasksResponse {
  success: boolean
  data: {
    workflowId: string
    tasks: WorkflowExecutionTask[]
  }
  error?: string
}

export interface WorkflowExecutionHistoryItem {
  executionId: string
  id: string // Alias for executionId for UI convenience
  workflowId: string
  status: string
  startedAt: string
  completedAt?: string
  duration: number
  taskCount: number
  completedCount: number
  failedCount: number
  error?: string
}

export interface WorkflowHistoryResponse {
  success: boolean
  data: {
    workflowId: string
    executions: WorkflowExecutionHistoryItem[]
  }
  error?: string
}

export interface CreateWorkflowRequest {
  name: string
  description?: string
  definition: WorkflowDefinition
  projectId: string
  initialTask?: string
}

export interface CreateWorkflowResponse {
  success: boolean
  data: {
    id: string
    name: string
    description?: string
    status: WorkflowStatusType
    projectId: string
    createdAt: string
    executionId: string
    initialTask?: string
  }
  error?: string
}