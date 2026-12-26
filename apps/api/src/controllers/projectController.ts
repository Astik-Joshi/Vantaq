import { prisma } from '../lib/prisma'
import { projectSchema } from '../validators/projectValidators'
import { BadRequestError, ConflictError } from '../types/errors'

// Create a new project (owner only)
export async function createProject(data: {
  name: string
  description?: string
  ownerId: string
}) {
  const result = projectSchema.safeParse({
    name: data.name,
    description: data.description
  })

  if (!result.success) {
    throw new BadRequestError('Invalid project data')
  }

  try {
    const project = await prisma.project.create({
      data: {
        name: result.data.name,
        description: result.data.description,
        slug: result.data.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
        owner: {
          connect: { id: data.ownerId }
        }
      }
    })

    return project
  } catch (error: any) {
    if (error?.code === 'P2002') {
      throw new ConflictError('A project with this name or slug already exists')
    }
    throw error
  }
}

// Get all projects with pagination and optional user filtering
export async function getProjects(filters: {
  skip: number
  limit: number
  userId?: string
}) {
  const where = filters.userId
    ? {
      ownerId: filters.userId
    }
    : {}

  const [projects, total] = await prisma.$transaction([
    prisma.project.findMany({
      where,
      skip: filters.skip,
      take: filters.limit,
      orderBy: { createdAt: 'desc' }
    }),
    prisma.project.count({ where })
  ])

  return { projects, total }
}

// Get a single project by ID with ownership check
export async function getProjectById(projectId: string, userId?: string) {
  const where = userId
    ? { id: projectId, ownerId: userId }
    : { id: projectId }

  const project = await prisma.project.findUnique({
    where,
    include: {
      owner: {
        select: { id: true, name: true, email: true }
      }
    }
  })

  if (!project) {
    return null
  }

  // If userId is provided, verify ownership
  if (userId && project.ownerId !== userId) {
    return null
  }

  return project
}

// Update a project (owner only)
export async function updateProject(projectId: string, data: {
  name?: string
  description?: string
}, userId: string) {
  const project = await prisma.project.findUnique({
    where: { id: projectId }
  })

  if (!project) {
    return null
  }

  // Verify ownership
  if (project.ownerId !== userId) {
    return null
  }

  // Use safeParse for validation
  const result = projectSchema.safeParse({
    name: data.name,
    description: data.description
  })

  if (!result.success) {
    throw new BadRequestError('Invalid project data')
  }

  const updatedProject = await prisma.project.update({
    where: { id: projectId },
    data: {
      name: result.data.name,
      description: result.data.description,
      slug: result.data.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
    }
  })

  return updatedProject
}

// Delete a project (owner only)
export async function deleteProject(projectId: string, userId: string) {
  const project = await prisma.project.findUnique({
    where: { id: projectId }
  })

  if (!project) {
    return false
  }

  // Verify ownership
  if (project.ownerId !== userId) {
    return false
  }

  await prisma.project.delete({
    where: { id: projectId }
  })

  return true
}