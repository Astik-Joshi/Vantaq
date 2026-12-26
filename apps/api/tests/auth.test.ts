import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import request from 'supertest'
import bcrypt from 'bcrypt'
import { app, server } from '../src/server'
import { prisma } from '../src/lib/prisma'
import { dbAvailable } from './setup'

if (!dbAvailable) {
  // Skip all tests in this file when database is not available
  describe.skip('Authentication Routes', () => {
    it('should skip all tests when database unavailable', () => {})
  })
} else {
  describe('Authentication Routes', () => {
    let testUserEmail: string

    beforeAll(async () => {
      // Create a test user for auth tests with a real bcrypt hash
      testUserEmail = `auth-test-${Date.now()}@example.com`
      const passwordHash = await bcrypt.hash('TestPass123!', 10)
      await prisma.user.create({
        data: {
          email: testUserEmail,
          password: passwordHash,
          name: 'Auth Test User'
        }
      })
    })

    afterAll(async () => {
      // Clean up test user
      await prisma.user.deleteMany({
        where: { email: testUserEmail }
      })
      server.close()
    })

    describe('POST /api/v1/auth/register', () => {
      it('should register a new user successfully', async () => {
        const response = await request(app)
          .post('/api/v1/auth/register')
          .send({
            email: `new-user-${Date.now()}@example.com`,
            password: 'ValidPass123!',
            name: 'New User'
          })
          .set('Accept', 'application/json')

        expect(response.status).toBe(201)
        expect(response.body.success).toBe(true)
        expect(response.body.data).toHaveProperty('user')
        expect(response.body.data.user).toHaveProperty('id')
        expect(response.body.data.user).toHaveProperty('email')
        expect(response.body.data.user.email).toContain('@example.com')
      })

      it('should reject registration with invalid email', async () => {
        const response = await request(app)
          .post('/api/v1/auth/register')
          .send({
            email: 'invalid-email',
            password: 'ValidPass123!'
          })
          .set('Accept', 'application/json')

        expect(response.status).toBe(400)
        expect(response.body.success).toBe(false)
      })

      it('should reject registration with weak password', async () => {
        const response = await request(app)
          .post('/api/v1/auth/register')
          .send({
            email: 'weak-pass@example.com',
            password: '123'
          })
          .set('Accept', 'application/json')

        expect(response.status).toBe(400)
        expect(response.body.success).toBe(false)
      })

      it('should reject duplicate email registration', async () => {
        const response = await request(app)
          .post('/api/v1/auth/register')
          .send({
            name: 'Duplicate User',
            email: testUserEmail,
            password: 'ValidPass123!'
          })
          .set('Accept', 'application/json')

        expect(response.status).toBe(409)
        expect(response.body.success).toBe(false)
      })
    })

    describe('POST /api/v1/auth/login', () => {
      it('should login with valid credentials', async () => {
        const response = await request(app)
          .post('/api/v1/auth/login')
          .send({
            email: testUserEmail,
            password: 'TestPass123!'
          })
          .set('Accept', 'application/json')

        expect(response.status).toBe(200)
        expect(response.body.success).toBe(true)
        expect(response.body).toHaveProperty('accessToken')
      })

      it('should login successfully without CSRF token', async () => {
        const response = await request(app)
          .post('/api/v1/auth/login')
          .send({
            email: testUserEmail,
            password: 'TestPass123!'
          })
          .set('Accept', 'application/json')

        // Auth endpoints are CSRF-exempt (use HttpOnly refresh tokens)
        expect(response.status).toBe(200)
        expect(response.body.success).toBe(true)
        expect(response.body).toHaveProperty('accessToken')
      })
    })

    describe('POST /api/v1/auth/refresh-token', () => {
      it('should reject refresh without refresh token', async () => {
        const response = await request(app)
          .post('/api/v1/auth/refresh-token')
          .send({})
          .set('Accept', 'application/json')

        expect(response.status).toBe(401)
        expect(response.body.success).toBe(false)
      })

      it('should refresh access token without CSRF token', async () => {
        const loginRes = await request(app)
          .post('/api/v1/auth/login')
          .send({
            email: testUserEmail,
            password: 'TestPass123!'
          })
          .set('Accept', 'application/json')

        const cookies = loginRes.headers['set-cookie']
        const response = await request(app)
          .post('/api/v1/auth/refresh-token')
          .set('Cookie', cookies)
          .send({})
          .set('Accept', 'application/json')

        // Auth endpoints are CSRF-exempt (use HttpOnly refresh cookies)
        expect(response.status).toBe(200)
        expect(response.body.success).toBe(true)
        expect(response.body.data).toHaveProperty('accessToken')
      })
    })

    describe('POST /api/v1/auth/logout', () => {
      it('should handle logout request', async () => {
        const response = await request(app)
          .post('/api/v1/auth/logout')
          .set('Accept', 'application/json')

        // Logout should work (either 200 or 401 if not authenticated)
        expect([200, 401]).toContain(response.status)
      })

      it('should handle logout without CSRF token', async () => {
        const response = await request(app)
          .post('/api/v1/auth/logout')
          .set('Accept', 'application/json')

        // Logout should work without CSRF (just clears refresh token cookie)
        expect([200, 401]).toContain(response.status)
      })
    })
  })
}