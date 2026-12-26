import crypto from 'crypto'
import bcrypt from 'bcrypt'
import jwt from 'jsonwebtoken'
import { prisma } from '../lib/prisma'
import { redisClient } from '../lib/redis'
import { env, validateProductionSecrets } from '../lib/env'
import { BadRequestError, UnauthorizedError, NotFoundError, ConflictError, ServiceUnavailableError } from '../types/errors'

/**
 * Refresh token store interface
 */
interface RefreshTokenRecord {
  token: string
  userId: string
  issuedAt: string
  expiresAt: string
  revokedAt: string | null | undefined
  version: number
  replacedBy?: string
}

/**
 * Token store abstraction - uses shared Redis client in production (fail-closed)
 * and allows in-memory fallback only in non-production environments.
 */
class TokenStore {
  private memoryStore: Map<string, RefreshTokenRecord> = new Map()

  private getRedis(): typeof redisClient {
    return redisClient
  }

  async get(token: string): Promise<RefreshTokenRecord | undefined> {
    const client = this.getRedis()
    if (client) {
      try {
        const data = await client.get(`refresh:${token}`)
        if (!data) return undefined
        return JSON.parse(data) as RefreshTokenRecord
      } catch (err) {
        if (env.NODE_ENV === 'production') {
          throw new ServiceUnavailableError('Session store unavailable')
        }
        return this.memoryStore.get(token)
      }
    }
    if (env.NODE_ENV === 'production') {
      throw new ServiceUnavailableError('Session store is not configured')
    }
    return this.memoryStore.get(token)
  }

  async set(token: string, record: RefreshTokenRecord): Promise<void> {
    const client = this.getRedis()
    if (client) {
      const expiresAt = new Date(record.expiresAt).getTime()
      const ttlSeconds = Math.max(1, Math.floor((expiresAt - Date.now()) / 1000))
      try {
        await client.setEx(`refresh:${token}`, ttlSeconds, JSON.stringify(record))
        return
      } catch (err) {
        if (env.NODE_ENV === 'production') {
          throw new ServiceUnavailableError('Session store unavailable')
        }
      }
    }
    if (env.NODE_ENV === 'production') {
      throw new ServiceUnavailableError('Session store is not configured')
    }
    this.memoryStore.set(token, record)
  }

  async delete(token: string): Promise<boolean> {
    const client = this.getRedis()
    if (client) {
      try {
        await client.del(`refresh:${token}`)
        return true
      } catch (err) {
        if (env.NODE_ENV === 'production') {
          throw new ServiceUnavailableError('Session store unavailable')
        }
      }
    }
    if (env.NODE_ENV === 'production') {
      throw new ServiceUnavailableError('Session store is not configured')
    }
    return this.memoryStore.delete(token)
  }
}

// In-memory store for refresh tokens (fallback when Redis unavailable)
const refreshTokenStore = new TokenStore()

// Token TTL in milliseconds
const TOKEN_TTL = 30 * 24 * 60 * 60 * 1000 // 30 days

/**
 * Revoke a refresh token by setting revokedAt timestamp
 */
async function revokeRefreshToken(token: string): Promise<boolean> {
  const record = await refreshTokenStore.get(token)
  if (!record) return false

  record.revokedAt = new Date().toISOString()
  await refreshTokenStore.set(token, record)
  return true
}

async function revokeRefreshTokenWithReplacement(token: string, replacementToken: string): Promise<boolean> {
  const record = await refreshTokenStore.get(token)
  if (!record) return false

  record.revokedAt = new Date().toISOString()
  record.replacedBy = replacementToken
  await refreshTokenStore.set(token, record)
  return true
}

/**
 * Validate that a refresh token is not revoked and is still valid
 */
async function validateRefreshToken(token: string): Promise<{
  valid: boolean
  record: RefreshTokenRecord | null
}> {
  const record = await refreshTokenStore.get(token)
  if (!record) return { valid: false, record: null }

  if (record.revokedAt) return { valid: false, record }

  if (new Date(record.expiresAt) < new Date()) {
    // Token expired - revoke it
    record.revokedAt = new Date().toISOString()
    await refreshTokenStore.set(token, record)
    return { valid: false, record }
  }

  return { valid: true, record }
}

/**
 * Create a refresh token record
 */
function createTokenRecord(token: string, userId: string, version: number = 1): RefreshTokenRecord {
  const now = new Date()
  return {
    token,
    userId,
    issuedAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + TOKEN_TTL).toISOString(),
    revokedAt: version === 1 ? null : undefined,
    version
  }
}

/**
 * User registration
 */
export async function register(
  name: string,
  email: string,
  password: string
): Promise<{
  user: {
    id: string
    name: string | null
    email: string
    createdAt: Date
  }
  accessToken: string
  refreshToken: string
}> {
  // Validate input using schema
  const { registerSchema } = await import('../validators/authValidators')
  const result = registerSchema.safeParse({ name, email, password })
  if (!result.success) {
    throw new BadRequestError('Invalid input data')
  }

  // Check if user already exists
  const existingUser = await prisma.user.findUnique({
    where: { email: result.data.email.toLowerCase() }
  })

  if (existingUser) {
    throw new ConflictError('Email already registered')
  }

  // Hash password with bcrypt
  const saltRounds = 12
  const passwordHash = await bcrypt.hash(result.data.password, saltRounds)

  // Create user through Prisma
  const user = await prisma.user.create({
    data: {
      name: result.data.name,
      email: result.data.email.toLowerCase(),
      password: passwordHash
    }
  })

  // Generate access token - use validated email from input (guaranteed non-null)
  const accessToken = jwt.sign(
    { userId: user.id, email: result.data.email.toLowerCase() },
    env.JWT_SECRET,
    { expiresIn: env.JWT_ACCESS_EXPIRES_IN } as jwt.SignOptions
  )

  // Generate refresh token
  const refreshToken = jwt.sign(
    { userId: user.id, jti: crypto.randomUUID() },
    env.JWT_REFRESH_SECRET,
    { expiresIn: env.JWT_REFRESH_EXPIRES_IN } as jwt.SignOptions
  )

  // Store refresh token
  await refreshTokenStore.set(refreshToken, createTokenRecord(refreshToken, user.id))

  return {
    user: {
      id: user.id,
      name: user.name,
      email: result.data.email.toLowerCase(),
      createdAt: user.createdAt
    },
    accessToken,
    refreshToken
  }
}

/**
 * User login
 */
export async function login(
  email: string,
  password: string
): Promise<{
  user: {
    id: string
    name: string | null
    email: string
    createdAt: Date
  }
  accessToken: string
  refreshToken: string
}> {
  // Validate input using schema
  const { loginSchema } = await import('../validators/authValidators')
  const result = loginSchema.safeParse({ email, password })
  if (!result.success) {
    throw new UnauthorizedError('Invalid credentials')
  }

  // Find user by email (normalized to lowercase for consistent lookup)
  const user = await prisma.user.findUnique({
    where: { email: result.data.email.toLowerCase() }
  })

  if (!user) {
    throw new UnauthorizedError('Invalid credentials')
  }

  if (!user.password) {
    throw new UnauthorizedError('Invalid credentials')
  }

  // Verify password
  const passwordValid = await bcrypt.compare(result.data.password, user.password)

  if (!passwordValid) {
    throw new UnauthorizedError('Invalid credentials')
  }

  // Generate access token - use validated email from input (guaranteed non-null)
  const accessToken = jwt.sign(
    { userId: user.id, email: result.data.email.toLowerCase() },
    env.JWT_SECRET,
    { expiresIn: env.JWT_ACCESS_EXPIRES_IN } as jwt.SignOptions
  )

  // Generate refresh token
  const refreshToken = jwt.sign(
    { userId: user.id, jti: crypto.randomUUID() },
    env.JWT_REFRESH_SECRET,
    { expiresIn: env.JWT_REFRESH_EXPIRES_IN } as jwt.SignOptions
  )

  // Store refresh token
  await refreshTokenStore.set(refreshToken, createTokenRecord(refreshToken, user.id))

  return {
    user: {
      id: user.id,
      name: user.name,
      email: result.data.email.toLowerCase(),
      createdAt: user.createdAt
    },
    accessToken,
    refreshToken
  }
}

/**
 * Get current user profile
 */
export async function getMe(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      name: true,
      email: true,
      createdAt: true
    }
  })

  if (!user) {
    throw new NotFoundError('User not found')
  }

  if (!user.email) {
    throw new UnauthorizedError('User email not set')
  }

  return {
    id: user.id,
    name: user.name,
    email: user.email,
    createdAt: user.createdAt
  }
}

/**
 * Refresh access token using refresh token
 */
const refreshInFlight = new Map<string, Promise<{ accessToken: string; refreshToken: string }>>()

export async function refreshAccessToken(
  token: string
): Promise<{
  accessToken: string
  refreshToken: string
}> {
  const existing = refreshInFlight.get(token)
  if (existing) return existing

  const operation = rotateRefreshToken(token)
  refreshInFlight.set(token, operation)
  try {
    return await operation
  } finally {
    refreshInFlight.delete(token)
  }
}

async function rotateRefreshToken(
  token: string
): Promise<{
  accessToken: string
  refreshToken: string
}> {
  let payload: { userId: string }

  try {
    payload = jwt.verify(token, env.JWT_REFRESH_SECRET) as { userId: string }
  } catch (error) {
    throw new UnauthorizedError('Invalid refresh token')
  }

  // Validate refresh token against store (revocation check)
  const validation = await validateRefreshToken(token)
  if (!validation.valid) {
    const revokedRecord = validation.record
    if (revokedRecord?.replacedBy) {
      const replacementRecord = await refreshTokenStore.get(revokedRecord.replacedBy)
      if (replacementRecord && !replacementRecord.revokedAt &&
          new Date(replacementRecord.expiresAt) >= new Date()) {
        const user = await prisma.user.findUnique({ where: { id: payload.userId } })
        if (user?.email) {
          const accessToken = jwt.sign(
            { userId: user.id, email: user.email.toLowerCase() },
            env.JWT_SECRET,
            { expiresIn: env.JWT_ACCESS_EXPIRES_IN } as jwt.SignOptions
          )
          return {
            accessToken,
            refreshToken: revokedRecord.replacedBy
          }
        }
      }
    }
    throw new UnauthorizedError('Invalid refresh token')
  }

  const record = validation.record!

  // Find user
  const user = await prisma.user.findUnique({
    where: { id: payload.userId }
  })

  if (!user) {
    throw new NotFoundError('User not found')
  }

  // Generate new access token - use user.id.email from the stored token record
  // Note: user.email can be null in Prisma but we need it for JWT
  // The email should have been set during registration and is required for auth
  if (!user.email) {
    throw new UnauthorizedError('User email not set - cannot issue token')
  }
  const accessToken = jwt.sign(
    { userId: user.id, email: user.email.toLowerCase() },
    env.JWT_SECRET,
    { expiresIn: env.JWT_ACCESS_EXPIRES_IN } as jwt.SignOptions
  )

  // Increment version for next rotation
  const newVersion = record.version + 1

  // Generate new refresh token
  const newRefreshToken = jwt.sign(
    { userId: user.id, jti: crypto.randomUUID() },
    env.JWT_REFRESH_SECRET,
    { expiresIn: env.JWT_REFRESH_EXPIRES_IN } as jwt.SignOptions
  )

  // Store the new refresh token and revoke the old one
  await refreshTokenStore.set(newRefreshToken, createTokenRecord(newRefreshToken, user.id, newVersion))
  await revokeRefreshTokenWithReplacement(token, newRefreshToken)

  return {
    accessToken,
    refreshToken: newRefreshToken
  }
}

/**
 * Logout / invalidate refresh token
 */
export async function logout(refreshToken: string): Promise<void> {
  await revokeRefreshToken(refreshToken)
}

/**
 * Validate production secrets at startup
 * Call this in server.ts after env is loaded
 */
export function validateSecrets() {
  validateProductionSecrets()
}