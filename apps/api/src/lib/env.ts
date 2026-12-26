import { z, ZodError } from 'zod'

/**
 * Environment variable validation schema
 *
 * Security requirements:
 * - JWT secrets must be at least 32 characters in production
 * - All required secrets must be present
 * - NODE_ENV must be a valid value
 */
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  DATABASE_URL: z.string().url(),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  JWT_REFRESH_SECRET: z.string().min(32, 'JWT_REFRESH_SECRET must be at least 32 characters'),
  JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
  JWT_REFRESH_EXPIRES_IN: z.string().default('30d'),
  PORT: z.coerce.number().default(3000),
  CORS_ORIGIN: z.string().default('http://localhost:3000').refine(
    (value) => {
      const origins = value.split(',').map(v => v.trim()).filter(Boolean)
      return origins.length > 0 && origins.every(o => {
        try {
          new URL(o)
          return true
        } catch {
          return false
        }
      })
    },
    'CORS_ORIGIN must be a valid URL or comma-separated list of URLs'
  ),
  REDIS_URL: z.string().url().optional(),
})

/**
 * Validate and parse environment variables at startup
 * Throws descriptive error if validation fails
 */
function parseEnv(): z.infer<typeof envSchema> {
  try {
    return envSchema.parse(process.env)
  } catch (error) {
    if (error instanceof ZodError) {
      const issues = error.issues.map(issue => `${issue.path.join('.')} ${issue.message}`).join('\n')
      throw new Error(`Environment validation failed:\n${issues}`)
    }
    throw error
  }
}

export const env = parseEnv()

/**
 * Production environment check for secrets
 * Use this at app startup to warn about weak configuration
 */
export function validateProductionSecrets(): void {
  if (env.NODE_ENV === 'production') {
    if (!env.JWT_SECRET || env.JWT_SECRET.length < 32) {
      throw new Error('CRITICAL: JWT_SECRET must be at least 32 characters in production')
    }
    if (!env.JWT_REFRESH_SECRET || env.JWT_REFRESH_SECRET.length < 32) {
      throw new Error('CRITICAL: JWT_REFRESH_SECRET must be at least 32 characters in production')
    }
    if (!process.env.REDIS_URL) {
      throw new Error('CRITICAL: REDIS_URL must be set in production for reliable session persistence')
    }
    const insecure = [
      'replace-with',
      'change-me',
      'development',
      'secret',
    ]
    if (insecure.some(value => env.JWT_SECRET.toLowerCase().includes(value))) {
      throw new Error('CRITICAL: JWT_SECRET contains an insecure development placeholder')
    }
    if (insecure.some(value => env.JWT_REFRESH_SECRET.toLowerCase().includes(value))) {
      throw new Error('CRITICAL: JWT_REFRESH_SECRET contains an insecure development placeholder')
    }
  }
}

// Export a function to validate environment without throwing on parse errors
export function validateEnv() {
  try {
    envSchema.parse(process.env)
    return { valid: true, errors: null }
  } catch (error) {
    const zodError = error as z.ZodError
    return { valid: false, errors: zodError.issues }
  }
}