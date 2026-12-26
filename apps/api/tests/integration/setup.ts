import { afterAll, afterEach, beforeAll } from 'vitest'
import { createClient } from 'redis'

const databaseUrl = process.env.INTEGRATION_DATABASE_URL
const redisUrl = process.env.INTEGRATION_REDIS_URL

if (!databaseUrl || !redisUrl) {
  throw new Error('Integration tests require INTEGRATION_DATABASE_URL and INTEGRATION_REDIS_URL')
}

const database = new URL(databaseUrl)
const redis = new URL(redisUrl)
if (database.hostname !== '127.0.0.1' || database.port !== '55432' ||
  database.pathname !== '/vantaq_integration') {
  throw new Error('Refusing integration tests: database URL is not the isolated integration database')
}
if (redis.hostname !== '127.0.0.1' || redis.port !== '56379') {
  throw new Error('Refusing integration tests: Redis URL is not the isolated integration service')
}

process.env.DATABASE_URL = databaseUrl
process.env.REDIS_URL = redisUrl
process.env.NODE_ENV = 'test'
process.env.JWT_SECRET = 'vantaq-integration-access-secret-not-for-production'
process.env.JWT_REFRESH_SECRET = 'vantaq-integration-refresh-secret-not-for-production'

const redisClient = createClient({ url: redisUrl })
let prisma: typeof import('../../src/lib/prisma').prisma

beforeAll(async () => {
  const prismaModule = await import('../../src/lib/prisma')
  prisma = prismaModule.prisma
  await Promise.all([prisma.$connect(), redisClient.connect()])
  ;(globalThis as Record<string, unknown>).redis = redisClient

  const schema = await prisma.$queryRaw<{
    jobs: string | null
    workflow_executions: string | null
    job_attempts: string | null
    dead_letter_jobs: string | null
  }[]>`
    SELECT to_regclass('public.jobs')::text AS jobs,
      to_regclass('public.workflow_executions')::text AS workflow_executions,
      to_regclass('public.job_attempts')::text AS job_attempts,
      to_regclass('public.dead_letter_jobs')::text AS dead_letter_jobs
  `
  if (!schema[0]?.jobs || !schema[0]?.workflow_executions ||
    !schema[0]?.job_attempts || !schema[0]?.dead_letter_jobs) {
    throw new Error('Integration database is missing required queue/workflow/DLQ migrations')
  }
})

afterEach(async () => {
  await prisma.$executeRaw`
    TRUNCATE TABLE "Workflow", "Project", "User", dead_letter_replays,
      dead_letter_jobs, job_attempts, jobs, workflow_execution_tasks,
      workflow_executions RESTART IDENTITY CASCADE
  `
  await redisClient.flushDb()
})

afterAll(async () => {
  delete (globalThis as Record<string, unknown>).redis
  if (redisClient.isOpen) await redisClient.quit()
  await prisma?.$disconnect()
})
