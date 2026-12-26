import 'dotenv/config'
import cookieParser from 'cookie-parser'
import express, { Express, Request, Response, NextFunction } from 'express'
import helmet from 'helmet'
import cors from 'cors' // CorsOptions is part of the cors package itself now

import { rateLimit } from 'express-rate-limit'
import morgan from 'morgan'
import { getCsrfTokenHandler } from './routes/csrfTokenRoutes'
import { prisma } from './lib/prisma'
import { redisClient } from './lib/redis'
import { env, validateProductionSecrets } from './lib/env'
import authRoutes from './routes/authRoutes'
import projectRoutes from './routes/projectRoutes'
import { registerJobRoutes } from './jobs/routes'
import { registerWorkerRoutes } from './jobs/workerRoutes'
import { registerQueueRoutes } from './jobs/queueRoutes'
import { errorHandler } from './middleware/errorHandler'
import { notFoundHandler } from './middleware/notFoundHandler'
import { setupSwagger } from './lib/swagger'
import { csrfProtection } from './middleware/csrfMiddleware'
import { getQueueStats } from './jobs/queueCoordinator'
import { workflowRoutes } from './workflows/routes'

// Initialize Express application
const app: Express = express()
validateProductionSecrets()

// Centralized configuration
app.set('env', env.NODE_ENV)

// Type augmentation for authenticated user
declare global {
  namespace Express {
    interface Request {
      user?: { userId: string; email: string }
    }
  }
}

// JSON request parsing
app.use(express.json({ limit: '10kb' }))
app.use(express.urlencoded({ extended: true, limit: '10kb' }))

// Cookie parser for secure token storage
app.use(cookieParser())

// Secure HTTP headers using Helmet
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      'script-src': ["'self'"],
      'style-src': ["'self'", "'unsafe-inline'"],
    },
  },
}))

// Configurable CORS
const corsOptions: cors.CorsOptions = {
  origin: (origin, callback) => {
    const allowedOrigins = env.CORS_ORIGIN.split(',').map(value => value.trim()).filter(Boolean)
    if (!origin || allowedOrigins.includes(origin)) {
      callback(null, true)
    } else {
      callback(new Error('Origin not allowed by CORS'))
    }
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-CSRF-Token'],
  maxAge: 86400
}
app.use(cors(corsOptions))

// Request logging with Morgan
app.use(morgan('combined', {
  skip: (req: Request, res: Response) => res.statusCode < 400,
  stream: {
    write: (message: string) => {
      const trimmed = message.trim()
      if (env.NODE_ENV === 'development') {
        console.log(trimmed)
      }
    }
  }
}))

// Rate limiting
const globalRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 1000, // allow normal dashboard polling while limiting abusive request volume
  standardHeaders: true,
  legacyHeaders: false,
  message: 'Too many requests from this IP, please try again later.'
})
app.use('/api/v1/', globalRateLimiter)

const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: 'Too many failed authentication attempts from this IP, please try again later.'
})
app.use('/api/v1/auth/login', authRateLimiter)
app.use('/api/v1/auth/register', authRateLimiter)

// Health check endpoints (no auth required)
app.get('/health', (req: Request, res: Response) => {
  res.json({
    success: true,
    data: {
      status: 'ok',
      timestamp: new Date().toISOString()
    }
  })
})

app.get('/health/ready', async (req: Request, res: Response) => {
  const checks: Record<string, 'ok' | 'failed'> = { postgres: 'failed', redis: 'failed' }
  try {
    await prisma.$queryRaw`SELECT 1`
    checks.postgres = 'ok'
  } catch {
    checks.postgres = 'failed'
  }
  try {
    if (!redisClient) throw new Error('Redis is not configured')
    await redisClient.ping()
    checks.redis = 'ok'
  } catch {
    checks.redis = 'failed'
  }

  const ready = Object.values(checks).every(status => status === 'ok')
  res.status(ready ? 200 : 503).json({
    success: ready,
    data: {
      status: ready ? 'ready' : 'degraded',
      checks,
      timestamp: new Date().toISOString()
    },
    ...(ready ? {} : { error: 'Service not ready' }),
  })
})

app.get('/metrics', async (req: Request, res: Response) => {
  const stats = await getQueueStats()
  res.setHeader('Content-Type', 'text/plain; version=0.0.4')
  res.send([
    '# HELP vantaq_queue_waiting_jobs Waiting jobs',
    '# TYPE vantaq_queue_waiting_jobs gauge',
    `vantaq_queue_waiting_jobs ${stats.waiting}`,
    '# HELP vantaq_queue_active_jobs Active jobs',
    '# TYPE vantaq_queue_active_jobs gauge',
    `vantaq_queue_active_jobs ${stats.active}`,
    '# HELP vantaq_queue_completed_jobs Completed jobs',
    '# TYPE vantaq_queue_completed_jobs gauge',
    `vantaq_queue_completed_jobs ${stats.completed}`,
    '# HELP vantaq_queue_failed_jobs Failed jobs',
    '# TYPE vantaq_queue_failed_jobs gauge',
    `vantaq_queue_failed_jobs ${stats.failed}`,
    '# HELP vantaq_process_uptime_seconds Process uptime',
    '# TYPE vantaq_process_uptime_seconds gauge',
    `vantaq_process_uptime_seconds ${process.uptime().toFixed(3)}`,
  ].join('\n'))
})

// Auth endpoints use bearer tokens for API access; refresh-token cookies remain HttpOnly.
app.use('/api/v1/auth', authRoutes)

// CSRF token bootstrap endpoint - allows frontend to obtain a CSRF token
// for use on state-changing non-auth endpoints (e.g., POST /api/v1/projects)
app.get('/api/v1/auth/csrf-token', getCsrfTokenHandler)

// Limit CSRF middleware to project routes; other API routes use bearer auth.
app.use('/api/v1/projects', csrfProtection)
app.use('/api/v1', projectRoutes)

app.use('/api/v1/workflows', workflowRoutes)

// Job queue API routes
registerJobRoutes(app)

// Worker monitoring API routes
registerWorkerRoutes(app)

// Queue management API routes
registerQueueRoutes(app)

// Setup Swagger UI documentation before catch-all handlers
setupSwagger(app)

// 404 and Error handling middleware (must be registered last)
app.use(notFoundHandler)
app.use(errorHandler)

// Start server
const server = app.listen(env.PORT, () => {
  console.log(`Server is running on port ${env.PORT} in ${env.NODE_ENV} mode`)
})

// Graceful shutdown handler
const shutdown = async (signal: string) => {
  console.log(`\n${signal} received, starting graceful shutdown...`)

  // Close Prisma connection first
  try {
    await prisma.$disconnect()
    console.log('Prisma connection closed')
  } catch (error) {
    console.error('Error disconnecting Prisma:', error)
  }

  // Close Redis connection
  try {
    if (redisClient && redisClient.isOpen) {
      await redisClient.quit()
      console.log('Redis connection closed')
    }
  } catch (error) {
    console.error('Error disconnecting Redis:', error)
  }

  // Close HTTP server
  server.close((err) => {
    if (err) {
      console.error('Error closing server:', err)
      process.exit(1)
    }
    console.log('HTTP server closed')
  })

  // Force shutdown after timeout
  setTimeout(() => {
    console.log('Forcefully shutting down after timeout')
    process.exit(1)
  }, 30000) // 30 second timeout
}

// Register signal handlers
process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))

export { app, server }