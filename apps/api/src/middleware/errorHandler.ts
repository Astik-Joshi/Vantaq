import { NextFunction, Request, Response } from 'express'
import { env } from '../lib/env'

// Centralized error handler
export const errorHandler = (
  error: Error,
  req: Request,
  res: Response,
  next: NextFunction
) => {
  const errCode = (error as any)?.code
  let statusCode = (error as any)?.statusCode || 500
  let message = (error as any)?.message || 'Internal Server Error'

  // Map Prisma unique constraint violations to 409 Conflict without leaking DB internals
  if (errCode === 'P2002') {
    statusCode = 409
    message = 'A resource with this identifier already exists'
  }

  // Log error details (never leak sensitive data)
  console.error(`[Error] ${statusCode}: ${message}`, {
    stack: process.env.NODE_ENV === 'development' ? error.stack : undefined,
    path: req.path,
    method: req.method
  })

  // Don't leak stack traces in production
  const response = {
    success: false,
    error: message,
    ...(process.env.NODE_ENV === 'development' && { stack: error.stack })
  }

  res.status(statusCode).json(response)
}

// Not found handler
export const notFoundHandler = (
  req: Request,
  res: Response
) => {
  res.status(404).json({
    success: false,
    error: 'Not Found',
    message: `Route ${req.method} ${req.originalUrl} not found`
  })
}

// Rate limiting middleware
export const rateLimiter = (options: {
  windowMs?: number
  max?: number
  message?: string
}) => {
  // Implement rate limiting using express-rate-limit or Redis
  // This is a framework for per-endpoint rate limiting
  return (req: Request, res: Response, next: NextFunction) => {
    next()
  }
}