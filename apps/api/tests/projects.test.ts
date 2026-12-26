import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import request from 'supertest'
import bcrypt from 'bcrypt'
import { app, server } from '../src/server'
import { prisma } from '../src/lib/prisma'
import { dbAvailable } from './setup'

if (!dbAvailable) {
  // Skip all tests in this file when database is not available
  describe.skip('Project Routes', () => {
    it('should skip all tests when database unavailable', () => {})
  })
} else {
  describe('Project Routes', () => {
    let testUserEmail: string
    let accessToken: string
    let csrfToken: string
    let csrfCookies: string | string[]

    beforeAll(async () => {
      // Create a test user for project tests with a real bcrypt hash
      testUserEmail = `project-test-${Date.now()}@example.com`
      const passwordHash = await bcrypt.hash('TestPass123!', 10)
      await prisma.user.create({
        data: {
          email: testUserEmail,
          password: passwordHash,
          name: 'Project Test User'
        }
      })

      // Get access token by logging in
      const loginResponse = await request(app)
        .post('/api/v1/auth/login')
        .send({
          email: testUserEmail,
          password: 'TestPass123!'
        })

      if (loginResponse.body.success) {
        accessToken = loginResponse.body.accessToken
      }

      const csrfRes = await request(app).get('/api/v1/auth/csrf-token')
      csrfToken = csrfRes.body.data?.csrfToken
      csrfCookies = csrfRes.headers['set-cookie']
    })

    afterAll(async () => {
      // Clean up test projects and user
      await prisma.project.deleteMany({
        where: { owner: { email: testUserEmail } }
      })
      await prisma.user.deleteMany({
        where: { email: testUserEmail }
      })
      server.close()
    })

    describe('GET /api/v1/health', () => {
      it('should return health status', async () => {
        const response = await request(app)
          .get('/health')
          .set('Accept', 'application/json')

        expect(response.status).toBe(200)
        expect(response.body.success).toBe(true)
        expect(response.body.data).toHaveProperty('status', 'ok')
      })
    })

    describe('GET /api/v1/projects', () => {
      it('should return empty array when no projects exist', async () => {
        const response = await request(app)
          .get('/api/v1/projects')
          .set('Authorization', `Bearer ${accessToken}`)
          .set('Accept', 'application/json')

        expect(response.status).toBe(200)
        expect(response.body.success).toBe(true)
        expect(response.body.data).toBeDefined()
      })
    })

    describe('POST /api/v1/projects', () => {
      const uniqueProjectName = `Test Project ${Date.now()}`

      it('should create a new project', async () => {
        const response = await request(app)
          .post('/api/v1/projects')
          .set('Authorization', `Bearer ${accessToken}`)
          .set('Cookie', csrfCookies)
          .set('X-CSRF-Token', csrfToken)
          .set('Accept', 'application/json')
          .send({
            name: uniqueProjectName,
            description: 'A test project for testing'
          })

        expect(response.status).toBe(201)
        expect(response.body.success).toBe(true)
        expect(response.body.data).toHaveProperty('project')
        expect(response.body.data.project).toHaveProperty('id')
        expect(response.body.data.project.name).toBe(uniqueProjectName)
      })

      it('should return 409 Conflict for duplicate project slug', async () => {
        const response = await request(app)
          .post('/api/v1/projects')
          .set('Authorization', `Bearer ${accessToken}`)
          .set('Cookie', csrfCookies)
          .set('X-CSRF-Token', csrfToken)
          .set('Accept', 'application/json')
          .send({
            name: uniqueProjectName,
            description: 'Duplicate slug test'
          })

        expect(response.status).toBe(409)
        expect(response.body.success).toBe(false)
        expect(response.body.error).toContain('already exists')
      })

      it('should reject project creation without auth', async () => {
        const response = await request(app)
          .post('/api/v1/projects')
          .set('Cookie', csrfCookies)
          .set('X-CSRF-Token', csrfToken)
          .set('Accept', 'application/json')
          .send({
            name: 'Unauthorized Project'
          })

        expect(response.status).toBe(401)
        expect(response.body.success).toBe(false)
      })

      it('should reject project creation with invalid input', async () => {
        const response = await request(app)
          .post('/api/v1/projects')
          .set('Authorization', `Bearer ${accessToken}`)
          .set('Cookie', csrfCookies)
          .set('X-CSRF-Token', csrfToken)
          .set('Accept', 'application/json')
          .send({
            name: '' // Empty name should fail validation
          })

        expect(response.status).toBe(400)
        expect(response.body.success).toBe(false)
      })
    })

    describe('CSRF Protection', () => {
      it('should reject POST to projects without CSRF token', async () => {
        const response = await request(app)
          .post('/api/v1/projects')
          .set('Authorization', `Bearer ${accessToken}`)
          .set('Accept', 'application/json')
          .send({
            name: 'CSRF Test Project'
          })

        // Without CSRF token, should be rejected (403 Forbidden)
        expect(response.status).toBe(403)
      })
    })
  })
}