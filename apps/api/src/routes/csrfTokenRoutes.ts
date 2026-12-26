import { Request, Response, NextFunction } from 'express'
import { csrfProtection } from '../middleware/csrfMiddleware'

/**
 * Get CSRF token for frontend use.
 *
 * This endpoint allows legitimate frontend requests to obtain a CSRF token
 * that can be submitted via the X-CSRF-Token header on state-changing requests
 * to non-auth endpoints (e.g., POST /api/v1/projects).
 *
 * The csurf middleware generates the token from the request cookie and makes it
 * available in req.csrfToken(). This endpoint returns that token in the response
 * body so the frontend can store it (e.g., in a non-HttpOnly cookie or local state)
 * and include it as X-CSRF-Token on subsequent requests.
 *
 * Security rationale:
 * - CSRF tokens are NOT set in HttpOnly cookies (frontend needs to read them)
 * - A separate, non-HttpOnly session cookie or in-memory state is used
 * - The token is bound to the session via the csurf middleware's cookie validation
 * - Auth routes remain CSRF-exempt because they use HttpOnly refresh tokens,
 *   making the double-submit cookie pattern incompatible
 *
 * @route GET /api/v1/auth/csrf-token
 * @group Auth
 * @security bearerAuth - optional; this endpoint is safe to call without auth
 * @returns {object} 200 - CSRF token and usage guidance
 * @returns {object} 400 - CSRF token unavailable (should not happen with proper config)
 */
export const getCsrfTokenHandler = (req: Request, res: Response, next: NextFunction) => {
  try {
    csrfProtection(req, res, () => {
      // After csurf processes, req.csrfToken() should be available
      const tokenFactory = (req as any).csrfToken
      if (typeof tokenFactory !== 'function') {
        return res.status(400).json({
          success: false,
          error: 'CSRF token unavailable'
        })
      }
      const token = tokenFactory()

      if (!token) {
        return res.status(400).json({
          success: false,
          error: 'CSRF token unavailable'
        })
      }

      return res.status(200).json({
        success: true,
        data: {
          csrfToken: token,
          // Guidance for frontend
          header: 'X-CSRF-Token',
          description: 'Include this token in X-CSRF-Token header on state-changing requests'
        }
      })
    })
  } catch (error) {
    next(error)
  }
}

export default getCsrfTokenHandler
