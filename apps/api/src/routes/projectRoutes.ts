import { Request, Response, NextFunction, Router } from 'express'
import { getProjects, getProjectById, createProject, updateProject, deleteProject } from '../controllers/projectController'
import { authenticate } from '../middleware/authMiddleware'
import { projectSchema } from '../validators/projectValidators'
import { NotFoundError, UnauthorizedError } from '../types/errors'

/**
 * Project routes
 * @group Projects
 * @security bearerAuth
 */
const router: Router = Router()

/**
 * Create a new project
 * @route POST /api/v1/projects
 * @group Projects
 * @security bearerAuth
 * @param {object} request.body - Project creation data
 * @param {string} request.body.name - Project name
 * @param {string} [request.body.description] - Project description
 * @returns {object} 201 - Project created successfully
 * @returns {object} 400 - Invalid project data
 * @returns {object} 401 - Authentication required
 */
router.post(
  '/projects',
  authenticate,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = projectSchema.safeParse(req.body)
      if (!result.success) {
        return res.status(400).json({
          success: false,
          error: 'Invalid project data',
          details: result.error.format()
        })
      }

      const userId = req.user?.userId
      if (!userId) {
        throw new UnauthorizedError('Authentication required')
      }

      const project = await createProject({
        name: result.data.name,
        description: result.data.description,
        ownerId: userId
      })

      return res.status(201).json({
        success: true,
        data: {
          project: {
            id: project.id,
            name: project.name,
            description: project.description,
            slug: project.slug,
            createdAt: project.createdAt
          }
        }
      })
    } catch (error) {
      next(error)
    }
  }
)

/**
 * Get all projects with pagination and ownership
 * @route GET /api/v1/projects
 * @group Projects
 * @security bearerAuth
 * @param {number} [request.query.page] - Page number (default: 1)
 * @param {number} [request.query.limit] - Items per page (default: 10)
 * @returns {object} 200 - List of projects with pagination
 */
router.get(
  '/projects',
  authenticate,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const page = parseInt(req.query.page as string) || 1
      const limit = parseInt(req.query.limit as string) || 10
      const skip = (page - 1) * limit

      const userId = req.user?.userId

      const { projects, total } = await getProjects({
        skip,
        limit,
        userId
      })

      return res.status(200).json({
        success: true,
        data: {
          projects,
          pagination: {
            total,
            page,
            limit,
            totalPages: Math.ceil(total / limit)
          }
        }
      })
    } catch (error) {
      next(error)
    }
  }
)

/**
 * Get a single project with ownership check
 * @route GET /api/v1/projects/:projectId
 * @group Projects
 * @security bearerAuth
 * @param {string} request.params.projectId - Project ID
 * @returns {object} 200 - Project data
 * @returns {object} 404 - Project not found or unauthorized
 */
router.get(
  '/projects/:projectId',
  authenticate,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = req.user?.userId
      const projectId = req.params.projectId as string
      const project = await getProjectById(projectId, userId)

      if (!project) {
        return res.status(404).json({
          success: false,
          error: 'Project not found or unauthorized'
        })
      }

      return res.status(200).json({
        success: true,
        data: {
          project: {
            id: project.id,
            name: project.name,
            description: project.description,
            slug: project.slug,
            createdAt: project.createdAt
          }
        }
      })
    } catch (error) {
      next(error)
    }
  }
)

/**
 * Update a project with ownership check
 * @route PATCH /api/v1/projects/:projectId
 * @group Projects
 * @security bearerAuth
 * @param {string} request.params.projectId - Project ID
 * @param {object} request.body - Updated project data
 * @returns {object} 200 - Updated project data
 * @returns {object} 400 - Invalid project data
 * @returns {object} 404 - Project not found or unauthorized
 */
router.patch(
  '/projects/:projectId',
  authenticate,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      // Zod safeParse - use safeParse with the body data; the schema has description as optional so this works
      const result = projectSchema.safeParse(req.body)
      if (!result.success) {
        return res.status(400).json({
          success: false,
          error: 'Invalid project data',
          details: result.error.format()
        })
      }

      const projectId = req.params.projectId as string
      const userId = req.user?.userId

      if (!userId) {
        throw new UnauthorizedError('Authentication required')
      }

      const project = await updateProject(
        projectId,
        {
          name: result.data.name,
          description: result.data.description
        },
        userId
      )

      if (!project) {
        return res.status(404).json({
          success: false,
          error: 'Project not found or unauthorized'
        })
      }

      return res.status(200).json({
        success: true,
        data: {
          project: {
            id: project.id,
            name: project.name,
            description: project.description,
            slug: project.slug,
            createdAt: project.createdAt
          }
        }
      })
    } catch (error) {
      next(error)
    }
  }
)

/**
 * Delete a project with ownership check
 * @route DELETE /api/v1/projects/:projectId
 * @group Projects
 * @security bearerAuth
 * @param {string} request.params.projectId - Project ID
 * @returns {object} 204 - Project deleted successfully
 * @returns {object} 404 - Project not found or unauthorized
 */
router.delete(
  '/projects/:projectId',
  authenticate,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const projectId = req.params.projectId as string
      const userId = req.user?.userId

      if (!userId) {
        throw new UnauthorizedError('Authentication required')
      }

      const deleted = await deleteProject(projectId, userId)

      if (!deleted) {
        return res.status(404).json({
          success: false,
          error: 'Project not found or unauthorized'
        })
      }

      return res.status(204).json({
        success: true,
        data: null
      })
    } catch (error) {
      next(error)
    }
  }
)

export default router