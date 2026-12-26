import express from 'express'
import jwt from 'jsonwebtoken'
import request from 'supertest'
import { afterEach, describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import { prisma } from '../../src/lib/prisma'
import { registerJobRoutes } from '../../src/jobs/routes'
import { registerQueueRoutes } from '../../src/jobs/queueRoutes'
import { workflowRoutes } from '../../src/workflows/routes'
import { JobPriority } from '../../src/jobs/jobTypes'
import { enqueueJob } from '../../src/jobs/queueCoordinator'
import { registerJobHandler, startWorker } from '../../src/jobs/worker'

function token(userId: string): string {
  return jwt.sign({ userId, email: `${userId}@integration.test` }, process.env.JWT_SECRET!)
}

function createTestApp() {
  const app = express()
  app.use(express.json())
  app.use('/api/v1/workflows', workflowRoutes)
  registerJobRoutes(app)
  registerQueueRoutes(app)
  return app
}

afterEach(async () => {
  await prisma.$executeRaw`
    TRUNCATE TABLE "Workflow", "Project", "User", dead_letter_replays,
      dead_letter_jobs, job_attempts, jobs, workflow_execution_tasks,
      workflow_executions RESTART IDENTITY CASCADE
  `
  const client = (globalThis as Record<string, unknown>).redis as { flushDb: () => Promise<void> } | undefined
  await client?.flushDb()
})

describe('authenticated API ownership boundaries', () => {
  it('requires authentication and scopes job reads, queue listing, and workflow controls to the owner', async () => {
    const ownerId = randomUUID()
    const otherId = randomUUID()
    const owner = await prisma.user.create({
      data: { id: ownerId, email: `${ownerId}@integration.test` },
    })
    const other = await prisma.user.create({
      data: { id: otherId, email: `${otherId}@integration.test` },
    })
    const ownerProject = await prisma.project.create({
      data: { id: randomUUID(), name: 'Owner project', slug: randomUUID(), ownerId: owner.id },
    })
    const otherProject = await prisma.project.create({
      data: { id: randomUUID(), name: 'Other project', slug: randomUUID(), ownerId: other.id },
    })
    const definition = {
      name: 'Access boundary',
      tasks: [{ id: 'task', title: 'Task', handler: 'access-test' }],
    }
    const ownerWorkflow = await prisma.workflow.create({
      data: { id: randomUUID(), name: 'Owner workflow', projectId: ownerProject.id, definition },
    })
    const otherWorkflow = await prisma.workflow.create({
      data: { id: randomUUID(), name: 'Other workflow', projectId: otherProject.id, definition },
    })
    const jobId = `owner-job-${randomUUID()}`
    await enqueueJob({
      id: jobId,
      type: 'access-test',
      priority: JobPriority.NORMAL,
      payload: { secret: 'owner-only' },
      submittedBy: ownerId,
    })

    const app = createTestApp()
    expect((await request(app).get(`/api/v1/jobs/${jobId}`)).status).toBe(401)
    expect((await request(app).get(`/api/v1/jobs/${jobId}`).set('Authorization', `Bearer ${token(otherId)}`)).status).toBe(404)
    const ownerJob = await request(app)
      .get(`/api/v1/jobs/${jobId}`)
      .set('Authorization', `Bearer ${token(ownerId)}`)
    expect(ownerJob.status).toBe(200)
    expect(ownerJob.body.job.payload).toEqual({ secret: 'owner-only' })

    const otherWorkflowResponse = await request(app)
      .get(`/api/v1/workflows/${ownerWorkflow.id}`)
      .set('Authorization', `Bearer ${token(otherId)}`)
    expect(otherWorkflowResponse.status).toBe(404)
    const otherList = await request(app)
      .get('/api/v1/workflows')
      .set('Authorization', `Bearer ${token(otherId)}`)
    expect(otherList.body.data.map((workflow: { id: string }) => workflow.id)).toEqual([otherWorkflow.id])
    const crossOwnerCancel = await request(app)
      .post(`/api/v1/workflows/${ownerWorkflow.id}/cancel`)
      .set('Authorization', `Bearer ${token(otherId)}`)
      .send({})
    expect(crossOwnerCancel.status).toBe(404)

    const ownerQueue = await request(app)
      .get('/api/v1/queues/stats')
      .set('Authorization', `Bearer ${token(ownerId)}`)
    expect(ownerQueue.body.data.waiting).toBe(1)
  })

  it('accepts a user idempotency key without using it as a job identifier', async () => {
    const userId = randomUUID()
    await prisma.user.create({ data: { id: userId, email: `${userId}@integration.test` } })
    const app = createTestApp()
    const requestKey = `key-${randomUUID()}`
    const response = await request(app)
      .post('/api/v1/jobs/submit')
      .set('Authorization', `Bearer ${token(userId)}`)
      .send({ type: 'idempotency-test', payload: {}, idempotencyKey: requestKey })

    expect(response.status).toBe(201)
    expect(response.body.job.id).not.toBe(requestKey)
    const persisted = await prisma.$queryRaw<{ submitted_by: string; idempotency_key: string }[]>`
      SELECT submitted_by, idempotency_key FROM jobs WHERE id = ${response.body.job.id}
    `
    expect(persisted[0]).toEqual({ submitted_by: userId, idempotency_key: requestKey })
  })

  it('submits through the authenticated API and returns the real worker result', async () => {
    const userId = randomUUID()
    const type = `api-worker-${randomUUID()}`
    await prisma.user.create({ data: { id: userId, email: `${userId}@integration.test` } })
    registerJobHandler(type, async job => ({ received: job.payload.message }))
    const app = createTestApp()
    const controller = new AbortController()
    const worker = startWorker({
      id: `api-worker-${randomUUID()}`,
      name: 'API integration worker',
      concurrency: 1,
      heartbeatInterval: 10000,
      pollInterval: 10,
      signal: controller.signal,
    })

    try {
      const submitted = await request(app)
        .post('/api/v1/jobs/submit')
        .set('Authorization', `Bearer ${token(userId)}`)
        .send({ type, payload: { message: 'persisted result' } })
      expect(submitted.status).toBe(201)

      const deadline = Date.now() + 10000
      let completed: {
        body: { job?: { status?: string; result?: unknown; currentAttempt?: number } }
      } | undefined
      while (Date.now() < deadline) {
        const response = await request(app)
          .get(`/api/v1/jobs/${submitted.body.job.id}`)
          .set('Authorization', `Bearer ${token(userId)}`)
        if (response.body.job?.status === 'COMPLETED') {
          completed = response
          break
        }
        await new Promise(resolve => setTimeout(resolve, 25))
      }

      expect(completed?.body.job.result).toEqual({ received: 'persisted result' })
      expect(completed?.body.job.currentAttempt).toBe(1)
    } finally {
      controller.abort()
      await worker
    }
  })
})
