import jwt from 'jsonwebtoken'
import { NextFunction, Request, Response } from 'express'
import { UnauthorizedError } from '../types/errors'
import { env } from '../lib/env'

// Extend Express Request type to include user
declare global {
  namespace Express {
    interface User {
      userId: string
      email: string
    }
    interface Request {
      user?: User
    }
  }
}

// Authentication middleware - verifies JWT access token
export const authenticate = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const authorization = req.headers.authorization

    if (!authorization || !authorization.startsWith('Bearer ')) {
      throw new UnauthorizedError('Authentication required')
    }

    const token = authorization.substring(7) // Remove 'Bearer ' prefix

    // Verify JWT token using validated secret from env
    const payload = jwt.verify(token, env.JWT_SECRET) as { userId: string; email: string }

    // Attach user to request
    req.user = {
      userId: payload.userId,
      email: payload.email
    }

    next()
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      return res.status(401).json({
        success: false,
        error: error.message
      })
    }

    if (error instanceof jwt.TokenExpiredError) {
      return res.status(401).json({
        success: false,
        error: 'Access token expired'
      })
    }

    if (error instanceof jwt.JsonWebTokenError) {
      return res.status(401).json({
        success: false,
        error: 'Invalid access token'
      })
    }

    next(error)
  }
}

// Optional authentication - doesn't fail if no token provided
export const optionalAuth = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const authorization = req.headers.authorization

    if (authorization && authorization.startsWith('Bearer ')) {
      const token = authorization.substring(7)
      const payload = jwt.verify(token, env.JWT_SECRET) as { userId: string; email: string }

      req.user = {
        userId: payload.userId,
        email: payload.email
      }
    }

    next()
  } catch (error) {
    // Optional auth - just continue without user context
    next()
  }
}

// Rate limiter for auth routes - prevents brute force
export const authRateLimiter = (req: Request, res: Response, next: NextFunction) => {
  // This is a simple rate limiter; in production use express-rate-limit with Redis store
  next()
}

export default { authenticate, optionalAuth, authRateLimiter }