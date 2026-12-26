import { Request, Response, NextFunction } from 'express'
import csurf from 'csurf'

const configuredOrigins = process.env.CORS_ORIGIN?.split(',').map(origin => origin.trim())
export const csrfCookieSecure = process.env.CSRF_COOKIE_SECURE === 'true' ||
  (process.env.CSRF_COOKIE_SECURE !== 'false' &&
    (configuredOrigins?.length
      ? configuredOrigins.every(origin => origin.startsWith('https://'))
      : process.env.NODE_ENV === 'production'))

// Explicitly typed csurf middleware for CSRF protection
// csrf returns a RequestHandler; we annotate explicitly to avoid TS inference issues
// Both middleware instances use 'XSRF-TOKEN' cookie name to match the cookie
// set by csrfTokenRoutes.getCsrfTokenHandler (non-HttpOnly, JS-readable)
const cookieSameSite = csrfCookieSecure ? ('none' as const) : ('lax' as const)

export const csrfAuthProtection = csurf({
  cookie: {
    key: 'XSRF-TOKEN',
    httpOnly: false,
    secure: csrfCookieSecure,
    sameSite: cookieSameSite
  },
  ignoreMethods: ['GET', 'HEAD', 'OPTIONS']
}) as import('express').RequestHandler

export const csrfProtection = csurf({
  cookie: {
    key: 'XSRF-TOKEN',
    httpOnly: false,
    secure: csrfCookieSecure,
    sameSite: cookieSameSite
  },
  ignoreMethods: ['GET', 'HEAD', 'OPTIONS']
}) as import('express').RequestHandler

// Accepted csurf error types for proper typing
declare global {
  namespace Express {
    interface CsrfError {
      message?: string
      code?: string
      status?: number
    }
  }
}

// Authenticate middleware - validates CSRF token on state-changing auth endpoints
// For GET, HEAD, OPTIONS requests, skip CSRF check
// For state-changing requests, validate CSRF token via X-CSRF-Token header
export const authenticate = (req: Request, res: Response, next: NextFunction) => {
  // For GET, HEAD, OPTIONS requests, skip CSRF check
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    return next()
  }

  // For state-changing requests, validate CSRF token
  try {
    csrfAuthProtection(req, res, next)
  } catch (error) {
    // Check for csurf CsrfError via the global declaration, or by code
    const csrfError = error as { code?: string; message?: string; status?: number }
    if (csrfError.code === 'EBADCSRFTOKEN' || csrfError.message?.includes('CSRF')) {
      return res.status(403).json({
        success: false,
        error: 'Invalid or missing CSRF token'
      })
    }
    // Also check if it's a CsrfError by checking for the expected properties
    if (csrfError.code && (csrfError as any).code === 'EBADCSRFTOKEN') {
      return res.status(403).json({
        success: false,
        error: 'Invalid or missing CSRF token'
      })
    }
    next(error)
  }
}