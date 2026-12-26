import { z } from 'zod'

// Registration schema
export const registerSchema = z.object({
  name: z.string().min(1).max(100),
  email: z.string().email(),
  password: z.string().min(8).max(128)
})

export type RegisterInput = z.infer<typeof registerSchema>

// Login schema
export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1).max(128)
})

export type LoginInput = z.infer<typeof loginSchema>

// Password strength schema
export const passwordStrengthSchema = z.object({
  minLength: z.number().default(8),
  maxLength: z.number().default(128),
  requireLowercase: z.boolean().default(true),
  requireUppercase: z.boolean().default(true),
  requireNumbers: z.boolean().default(true),
  requireSymbols: z.boolean().default(false)
})

export type PasswordStrengthConfig = z.infer<typeof passwordStrengthSchema>

// API response schemas
export const apiResponseSchema = <T>(data: T) =>
  z.object({
    success: z.boolean(),
    data: z.unknown().optional(),
    error: z.string().optional(),
    meta: z.object({ total: z.number(), page: z.number(), limit: z.number() }).optional()
  })

export type ApiResponse<T> = z.infer<ReturnType<typeof apiResponseSchema<T>>>