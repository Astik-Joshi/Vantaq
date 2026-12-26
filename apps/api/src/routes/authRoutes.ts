import { Request, Response, NextFunction } from 'express'
import { register, login, getMe, refreshAccessToken, logout } from '../services/authService'
import { registerSchema, loginSchema } from '../validators/authValidators'
import { UnauthorizedError } from '../types/errors'
import { authenticate } from '../middleware/authMiddleware'
import { csrfCookieSecure } from '../middleware/csrfMiddleware'

/**
 * Register a new user
 * @route POST /api/v1/auth/register
 * @group Auth
 * @security bearerAuth
 * @param {object} request.body - User registration data
 * @param {string} request.body.name - User name
 * @param {string} request.body.email - User email
 * @param {string} request.body.password - User password
 * @returns {object} 201 - User registered successfully with access token
 * @returns {object} 400 - Invalid input data
 * @returns {object} 409 - Duplicate email
 */
export const registerHandler = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const result = registerSchema.safeParse(req.body)
    if (!result.success) {
      return res.status(400).json({
        success: false,
        error: 'Invalid input data',
        details: result.error.format()
      })
    }

    const { accessToken, refreshToken, user } = await register(
      result.data.name,
      result.data.email,
      result.data.password
    )

    // Set secure HttpOnly refresh token cookie
    res.cookie('refreshToken', refreshToken, {
      httpOnly: true,
      secure: csrfCookieSecure,
      sameSite: csrfCookieSecure ? 'none' : 'lax',
      maxAge: 30 * 24 * 60 * 60 * 1000 // 30 days
    })

    return res.status(201).json({
      success: true,
      data: {
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          createdAt: user.createdAt
        }
      },
      accessToken
    })
  } catch (error) {
    next(error)
  }
}

/**
 * Login an existing user
 * @route POST /api/v1/auth/login
 * @group Auth
 * @security bearerAuth
 * @param {object} request.body - Login credentials
 * @param {string} request.body.email - User email
 * @param {string} request.body.password - User password
 * @returns {object} 200 - Login successful with tokens
 * @returns {object} 401 - Invalid credentials
 */
export const loginHandler = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const result = loginSchema.safeParse(req.body)
    if (!result.success) {
      return res.status(400).json({
        success: false,
        error: 'Invalid input data'
      })
    }

    const { accessToken, refreshToken, user } = await login(
      result.data.email,
      result.data.password
    )

    // Set secure HttpOnly refresh token cookie
    res.cookie('refreshToken', refreshToken, {
      httpOnly: true,
      secure: csrfCookieSecure,
      sameSite: csrfCookieSecure ? 'none' : 'lax',
      maxAge: 30 * 24 * 60 * 60 * 1000 // 30 days
    })

    return res.status(200).json({
      success: true,
      data: {
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          createdAt: user.createdAt
        }
      },
      accessToken
    })
  } catch (error) {
    next(error)
  }
}

/**
 * Get current user profile (requires authentication)
 * @route GET /api/v1/auth/me
 * @group Auth
 * @security bearerAuth
 * @returns {object} 200 - User profile data
 * @returns {object} 401 - Authentication required
 */
export const getMeHandler = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = req.user?.userId
    if (!userId) {
      throw new UnauthorizedError('Authentication required')
    }

    const user = await getMe(userId)

    return res.status(200).json({
      success: true,
      data: {
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          createdAt: user.createdAt
        }
      }
    })
  } catch (error) {
    next(error)
  }
}

/**
 * Refresh access token (requires refresh token from cookie)
 * @route POST /api/v1/auth/refresh
 * @group Auth
 * @security bearerAuth
 * @param {object} request.body - Refresh token request body
 * @returns {object} 200 - New access and refresh tokens
 * @returns {object} 401 - Refresh token required or invalid
 */
export const refreshTokenHandler = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const refreshToken = req.cookies?.refreshToken || req.body?.refreshToken
    if (!refreshToken) {
      throw new UnauthorizedError('Refresh token required')
    }

    const { accessToken, refreshToken: newRefreshToken } = await refreshAccessToken(refreshToken)

    // Set new refresh token cookie
    res.cookie('refreshToken', newRefreshToken, {
      httpOnly: true,
      secure: csrfCookieSecure,
      sameSite: csrfCookieSecure ? 'none' : 'lax',
      maxAge: 30 * 24 * 60 * 60 * 1000 // 30 days
    })

    return res.status(200).json({
      success: true,
      data: {
        accessToken,
        refreshToken: newRefreshToken
      }
    })
  } catch (error) {
    next(error)
  }
}

/**
 * Logout (clears refresh token cookie)
 * @route POST /api/v1/auth/logout
 * @group Auth
 * @returns {object} 200 - Logout successful
 * @description Clears the refresh token cookie. Can be called without authentication.
 */
export const logoutHandler = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const refreshToken = req.cookies?.refreshToken || req.body?.refreshToken

    if (refreshToken) {
      await logout(refreshToken)
    }

    // Clear the refresh token cookie
    res.clearCookie('refreshToken', {
      httpOnly: true,
      secure: csrfCookieSecure,
      sameSite: 'strict'
    })

    return res.status(200).json({
      success: true,
      data: null
    })
  } catch (error) {
    next(error)
  }
}

// Export router with all handlers mounted
const router = require('express').Router()

router.post('/register', registerHandler)
router.post('/login', loginHandler)
router.get('/me', authenticate, getMeHandler)
router.post('/refresh-token', refreshTokenHandler)
router.post('/logout', logoutHandler)

export default router