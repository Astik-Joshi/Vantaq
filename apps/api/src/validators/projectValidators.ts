import { z } from 'zod'

// Project creation schema
export const projectSchema = z.object({
  name: z.string().min(1).max(200),
  description: z.string().max(500).optional()
})

export type ProjectInput = z.infer<typeof projectSchema>

// Project update schema (partial)
export const projectUpdateSchema = projectSchema.partial()

export type ProjectUpdateInput = z.infer<typeof projectUpdateSchema>