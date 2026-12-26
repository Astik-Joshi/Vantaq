import { Router, Request, Response, NextFunction } from 'express'
import {
  cancelWorkflowExecution,
  createWorkflowExecution,
  getWorkflowExecutionHistory,
  getWorkflowExecutionTasks,
  pauseWorkflowExecution,
  resumeWorkflowExecution,
  startWorkflowExecution,
} from './workflowExecutor'
import { prisma } from '../lib/prisma'
import { authenticate } from '../middleware/authMiddleware'
import { CreateWorkflowSchema, WorkflowDefinitionSchema, WorkflowStatus } from './workflowTypes'

const router: ReturnType<typeof Router> = Router()

async function ownsWorkflow(workflowId: string, userId: string): Promise<boolean> {
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT w.id
    FROM "Workflow" w
    JOIN "Project" p ON p.id = w."projectId"
    WHERE w.id = ${workflowId} AND p."ownerId" = ${userId}
  `
  return rows.length > 0
}

/**
 * POST /api/v1/workflows
 * Create a new workflow definition
 *
 * Body:
 * - name: string (required)
 * - description?: string
 * - projectId: string (required)
 * - definition: WorkflowDefinition schema
 * - initialTask?: string
 */
router.post('/', authenticate, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const result = CreateWorkflowSchema.safeParse(req.body)
    if (!result.success) {
      return res.status(400).json({
        success: false,
        error: 'Invalid workflow definition',
        details: result.error.format(),
      })
    }

    const { name, description, projectId, definition, initialTask } = result.data
    const userId = req.user?.userId
    if (!userId) return res.status(401).json({ success: false, error: 'Authentication required' })

    // Verify project exists
    const project = await prisma.project.findUnique({
      where: { id: projectId },
    })
    if (!project || project.ownerId !== userId) {
      return res.status(404).json({
        success: false,
        error: 'Project not found',
      })
    }

    // Generate ID for the workflow
    const workflowId = crypto.randomUUID()

    // Create workflow definition in database
    const workflow = await prisma.workflow.create({
      data: {
        id: workflowId,
        name,
        description,
        definition: definition as any,
        projectId,
      },
      include: {
        project: true,
      },
    })

    // Initialize workflow execution
    const execution = createWorkflowExecution(workflow.id, definition)

    res.status(201).json({
      success: true,
      data: {
        id: workflow.id,
        name,
        description,
        projectId: workflow.projectId,
        createdAt: workflow.createdAt,
        executionId: execution.executionId,
        status: execution.status,
        initialTask: execution.initialTask,
      },
      error: null,
    })
  } catch (error) {
    next(error)
  }
})

/**
 * GET /api/v1/workflows
 * List workflows for a project
 */
router.get(
  '/',
  authenticate,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = req.user?.userId
      if (!userId) return res.status(401).json({ success: false, error: 'Authentication required' })

      const workflows = await prisma.workflow.findMany({
        where: { project: { is: { ownerId: userId } } },
        orderBy: { createdAt: 'desc' },
        include: {
          project: true,
          executions: {
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: { status: true },
          },
        },
      })

      res.json({
        success: true,
        data: workflows.map(workflow => ({
          id: workflow.id,
          name: workflow.name,
          description: workflow.description,
          status: workflow.executions[0]?.status ?? WorkflowStatus.PENDING,
          projectId: workflow.projectId,
          createdAt: workflow.createdAt,
          updatedAt: workflow.updatedAt,
        })),
        error: null,
      })
    } catch (error) {
      next(error)
    }
  }
)

/**
 * GET /api/v1/workflows/:id
 * Get workflow details with execution status
 */
router.get(
  '/:id',
  authenticate,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id

      const workflow = await prisma.workflow.findUnique({
        where: { id },
        include: {
          project: true,
          executions: {
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: { status: true },
          },
        },
      })

      if (!workflow || !await ownsWorkflow(id, req.user!.userId)) {
        return res.status(404).json({
          success: false,
          error: 'Workflow not found',
        })
      }

      res.json({
        success: true,
        data: {
          id: workflow.id,
          name: workflow.name,
          description: workflow.description,
          status: workflow.executions[0]?.status ?? WorkflowStatus.PENDING,
          definition: workflow.definition,
          projectId: workflow.projectId,
          createdAt: workflow.createdAt,
          updatedAt: workflow.updatedAt,
        },
        error: null,
      })
    } catch (error) {
      next(error)
    }
  }
)

/**
 * POST /api/v1/workflows/:id/start
 * Start workflow execution
 */
router.post(
  '/:id/start',
  authenticate,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id

      const workflow = await prisma.workflow.findUnique({
        where: { id },
      })

      if (!workflow || !await ownsWorkflow(id, req.user!.userId)) {
        return res.status(404).json({
          success: false,
          error: 'Workflow not found',
        })
      }

      // Check authorization - user must own the project
      // In a full implementation, check (req as any).user.projectId === workflow.projectId

      const userId = (req as any).user?.userId || 'system'
      const execution = await startWorkflowExecution(
        id,
        WorkflowDefinitionSchema.parse(workflow.definition),
        userId,
      )

      res.json({
        success: true,
        data: {
          executionId: execution.executionId,
          workflowId: workflow.id,
          status: execution.status,
        },
        error: null,
      })
    } catch (error) {
      next(error)
    }
  }
)

/**
 * POST /api/v1/workflows/:id/cancel
 * Cancel a running workflow execution
 */
router.post(
  '/:id/cancel',
  authenticate,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id
      if (!await ownsWorkflow(id, req.user!.userId)) {
        return res.status(404).json({ success: false, error: 'Workflow not found' })
      }

      const executionId = typeof req.body?.executionId === 'string' ? req.body.executionId : undefined
      const latest = executionId
        ? await prisma.$queryRaw<{ id: string }[]>`
          SELECT id FROM workflow_executions WHERE id = ${executionId} AND workflow_id = ${id}
        `
        : await prisma.$queryRaw<{ id: string }[]>`
          SELECT id FROM workflow_executions WHERE workflow_id = ${id}
          ORDER BY created_at DESC LIMIT 1
        `
      if (!latest[0]) return res.status(404).json({ success: false, error: 'Workflow execution not found' })
      const cancelled = await cancelWorkflowExecution(latest[0].id)
      if (!cancelled) return res.status(409).json({ success: false, error: 'Workflow execution is not cancellable' })
      res.json({
        success: true,
        data: { executionId: latest[0].id, status: 'CANCELLED' },
        error: null,
      })
    } catch (error) {
      next(error)
    }
  }
)

/**
 * POST /api/v1/workflows/:id/pause
 * Pause a running workflow execution
 */
router.post(
  '/:id/pause',
  authenticate,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id
      if (!await ownsWorkflow(id, req.user!.userId)) {
        return res.status(404).json({ success: false, error: 'Workflow not found' })
      }

      const executionId = typeof req.body?.executionId === 'string' ? req.body.executionId : undefined
      const latest = executionId
        ? await prisma.$queryRaw<{ id: string }[]>`
          SELECT id FROM workflow_executions
          WHERE id = ${executionId} AND workflow_id = ${id} AND status = 'RUNNING'
        `
        : await prisma.$queryRaw<{ id: string }[]>`
          SELECT id FROM workflow_executions WHERE workflow_id = ${id} AND status = 'RUNNING'
          ORDER BY created_at DESC LIMIT 1
        `
      if (!latest[0]) return res.status(404).json({ success: false, error: 'Running workflow execution not found' })
      const paused = await pauseWorkflowExecution(latest[0].id)
      if (!paused) return res.status(409).json({ success: false, error: 'Workflow execution cannot be paused' })
      res.json({
        success: true,
        data: { executionId: latest[0].id, status: 'PAUSED' },
        error: null,
      })
    } catch (error) {
      next(error)
    }
  }
)

/**
 * POST /api/v1/workflows/:id/resume
 * Resume a paused workflow execution
 */
router.post(
  '/:id/resume',
  authenticate,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id
      if (!await ownsWorkflow(id, req.user!.userId)) {
        return res.status(404).json({ success: false, error: 'Workflow not found' })
      }

      const executionId = typeof req.body?.executionId === 'string' ? req.body.executionId : undefined
      const latest = executionId
        ? await prisma.$queryRaw<{ id: string }[]>`
          SELECT id FROM workflow_executions
          WHERE id = ${executionId} AND workflow_id = ${id} AND status = 'PAUSED'
        `
        : await prisma.$queryRaw<{ id: string }[]>`
          SELECT id FROM workflow_executions WHERE workflow_id = ${id} AND status = 'PAUSED'
          ORDER BY created_at DESC LIMIT 1
        `
      if (!latest[0]) return res.status(404).json({ success: false, error: 'Paused workflow execution not found' })
      const resumed = await resumeWorkflowExecution(latest[0].id, (req as any).user?.userId || 'system')
      if (!resumed) return res.status(409).json({ success: false, error: 'Workflow execution cannot be resumed' })
      res.json({
        success: true,
        data: { executionId: latest[0].id, status: 'RUNNING' },
        error: null,
      })
    } catch (error) {
      next(error)
    }
  }
)

/**
 * GET /api/v1/workflows/:id/tasks
 * Get task status for a workflow
 */
router.get(
  '/:id/tasks',
  authenticate,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id

      const workflow = await prisma.workflow.findUnique({ where: { id } })

      if (!workflow || !await ownsWorkflow(id, req.user!.userId)) {
        return res.status(404).json({
          success: false,
          error: 'Workflow not found',
        })
      }

      res.json({
        success: true,
        data: {
          workflowId: workflow.id,
          tasks: await getWorkflowExecutionTasks(workflow.id),
        },
        error: null,
      })
    } catch (error) {
      next(error)
    }
  }
)

/**
 * GET /api/v1/workflows/:id/history
 * Get workflow execution history
 */
router.get(
  '/:id/history',
  authenticate,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id

      const workflow = await prisma.workflow.findUnique({
        where: { id },
      })

      if (!workflow || !await ownsWorkflow(id, req.user!.userId)) {
        return res.status(404).json({
          success: false,
          error: 'Workflow not found',
        })
      }

      const executions = await getWorkflowExecutionHistory(workflow.id)
      res.json({
        success: true,
        data: {
          workflowId: workflow.id,
          executions,
        },
        error: null,
      })
    } catch (error) {
      next(error)
    }
  }
)

export { router as workflowRoutes }