import { execFile as execFileCallback, fork, ChildProcess } from 'node:child_process'
import { createServer, Server } from 'node:http'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it } from 'vitest'
import { prisma } from '../../src/lib/prisma'
import { enqueueJob, recoverStalledJobs } from '../../src/jobs/queueCoordinator'
import { JobPriority } from '../../src/jobs/jobTypes'

const execFile = promisify(execFileCallback)
const workerProcesses: WorkerProcess[] = []
const startEvents: { jobId: string; attempt: number }[] = []
const startWaiters: { predicate: () => boolean; resolve: () => void; timer: NodeJS.Timeout }[] = []
const releaseHandlers = new Map<string, () => void>()
const attemptsByJob = new Map<string, number>()
const activeByJob = new Map<string, number>()
let maxConcurrentHandlers = 0
let activeHandlers = 0
let autoRelease = false
let controlServer: Server | undefined
let stoppedPostgresId: string | undefined

interface WorkerProcess {
  child: ChildProcess
  exit: Promise<{ code: number | null; signal: NodeJS.Signals | null }>
  output: string
}

function gateKey(jobId: string, attempt: number): string {
  return `${jobId}:${attempt}`
}

function notifyStarted(jobId: string, attempt: number): void {
  startEvents.push({ jobId, attempt })
  for (const waiter of [...startWaiters]) {
    if (!waiter.predicate()) continue
    clearTimeout(waiter.timer)
    startWaiters.splice(startWaiters.indexOf(waiter), 1)
    waiter.resolve()
  }
}

function waitForStarts(predicate: () => boolean, label: string): Promise<void> {
  if (predicate()) return Promise.resolve()
  return new Promise((resolvePromise, reject) => {
    const waiter = {
      predicate,
      resolve: resolvePromise,
      timer: setTimeout(() => {
        startWaiters.splice(startWaiters.indexOf(waiter), 1)
        reject(new Error(`Timed out waiting for ${label}`))
      }, 20000),
    }
    startWaiters.push(waiter)
  })
}

async function startControlServer(): Promise<string> {
  controlServer = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost')
    if (url.pathname === '/run' && request.method === 'POST') {
      const chunks: Buffer[] = []
      request.on('data', chunk => chunks.push(Buffer.from(chunk)))
      request.on('end', () => {
        const body = JSON.parse(Buffer.concat(chunks).toString()) as { jobId: string }
        const attempt = (attemptsByJob.get(body.jobId) ?? 0) + 1
        attemptsByJob.set(body.jobId, attempt)
        const active = (activeByJob.get(body.jobId) ?? 0) + 1
        activeByJob.set(body.jobId, active)
        activeHandlers++
        maxConcurrentHandlers = Math.max(maxConcurrentHandlers, activeHandlers)

        let release!: () => void
        const held = new Promise<void>(resolvePromise => { release = resolvePromise })
        let finalized = false
        const finalize = () => {
          if (finalized) return
          finalized = true
          releaseHandlers.delete(gateKey(body.jobId, attempt))
          activeHandlers--
          activeByJob.set(body.jobId, Math.max(0, (activeByJob.get(body.jobId) ?? 1) - 1))
        }
        releaseHandlers.set(gateKey(body.jobId, attempt), release)
        response.on('close', () => {
          release()
          finalize()
        })
        notifyStarted(body.jobId, attempt)
        if (autoRelease) release()
        void held.then(() => {
          if (!response.destroyed) {
            response.writeHead(200, { 'content-type': 'application/json' })
            response.end(JSON.stringify({ jobId: body.jobId, attempt }))
          }
          finalize()
        })
      })
      return
    }

    if (url.pathname === '/release') {
      const jobId = url.searchParams.get('jobId') ?? ''
      const attempt = Number(url.searchParams.get('attempt'))
      const release = releaseHandlers.get(gateKey(jobId, attempt))
      if (!release) {
        response.writeHead(404).end()
        return
      }
      release()
      response.writeHead(204).end()
      return
    }

    response.writeHead(404).end()
  })

  await new Promise<void>((resolvePromise, reject) => {
    controlServer!.once('error', reject)
    controlServer!.listen(0, '127.0.0.1', () => resolvePromise())
  })
  const address = controlServer.address()
  if (!address || typeof address === 'string') throw new Error('Control server failed to bind')
  return `http://127.0.0.1:${address.port}`
}

function startWorker(workerId: string, controlUrl: string): WorkerProcess {
  const workerEntrypoint = resolve(process.cwd(), 'apps', 'api', 'dist', 'jobs', 'workerEntrypoint.js')
  const handlerModule = resolve(process.cwd(), 'apps', 'api', 'tests', 'integration', 'fixtures', 'processWorkerHandlers.cjs')
  const child = fork(workerEntrypoint, [], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      NODE_ENV: 'development',
      DATABASE_URL: process.env.INTEGRATION_DATABASE_URL,
      REDIS_URL: process.env.INTEGRATION_REDIS_URL,
      WORKER_ID: workerId,
      WORKER_NAME: workerId,
      WORKER_CONCURRENCY: '2',
      WORKER_HEARTBEAT_INTERVAL: '3000',
      WORKER_POLL_INTERVAL: '25',
      WORKER_HANDLER_MODULE: handlerModule,
      PROCESS_HANDLER_URL: controlUrl,
    },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  })
  const worker: WorkerProcess = {
    child,
    output: '',
    exit: new Promise(resolvePromise => {
      child.once('exit', (code, signal) => resolvePromise({ code, signal }))
    }),
  }
  child.stdout?.on('data', data => { worker.output += data.toString() })
  child.stderr?.on('data', data => { worker.output += data.toString() })
  workerProcesses.push(worker)
  return worker
}

async function waitForOutput(worker: WorkerProcess, text: string): Promise<void> {
  if (worker.output.includes(text)) return
  await new Promise<void>((resolvePromise, reject) => {
    let deadline: NodeJS.Timeout
    let check: () => void
    const cleanup = () => {
      worker.child.stdout?.off('data', check)
      worker.child.stderr?.off('data', check)
    }
    check = () => {
      if (!worker.output.includes(text)) return
      clearTimeout(deadline)
      cleanup()
      resolvePromise()
    }
    deadline = setTimeout(() => {
      cleanup()
      reject(new Error(`Timed out waiting for worker output: ${text}`))
    }, 20000)
    worker.child.stdout?.on('data', check)
    worker.child.stderr?.on('data', check)
  })
}

async function waitForExit(worker: WorkerProcess): Promise<{ code: number | null; signal: NodeJS.Signals | null }> {
  if (worker.child.exitCode !== null || worker.child.signalCode !== null) return worker.exit
  return worker.exit
}

async function stopGracefully(worker: WorkerProcess): Promise<void> {
  if (worker.child.exitCode !== null || worker.child.signalCode !== null) return
  worker.child.send('shutdown')
  let deadline: NodeJS.Timeout
  const exit = await Promise.race([
    waitForExit(worker),
    new Promise<null>(resolvePromise => {
      deadline = setTimeout(() => resolvePromise(null), 10000)
    }),
  ])
  clearTimeout(deadline!)
  if (!exit) {
    worker.child.kill('SIGKILL')
    await worker.exit
    throw new Error(`Worker ${worker.child.pid} did not stop gracefully`)
  }
  expect(exit.code).toBe(0)
}

async function forceStop(worker: WorkerProcess): Promise<void> {
  if (worker.child.exitCode === null && worker.child.signalCode === null) {
    worker.child.kill('SIGKILL')
  }
  await worker.exit
}

async function release(jobId: string, attempt: number): Promise<void> {
  const response = await fetch(
    `${controlServerUrl}/release?jobId=${encodeURIComponent(jobId)}&attempt=${attempt}`,
  )
  if (!response.ok && response.status !== 404) throw new Error(`Failed to release test handler: ${response.status}`)
}

let controlServerUrl = ''

async function enqueueProbe(jobId: string, maxAttempts = 2): Promise<void> {
  const enqueued = await enqueueJob({
    id: jobId,
    type: 'process-probe',
    priority: JobPriority.NORMAL,
    payload: {},
    submittedBy: 'process-integration',
    maxAttempts,
  })
  if (!enqueued) throw new Error(`Job ${jobId} was not scheduled in Redis`)
}

async function waitForJobs(jobIds: string[], status: string): Promise<void> {
  const deadline = Date.now() + 20000
  while (Date.now() < deadline) {
    const rows = await prisma.$queryRaw<{ id: string; status: string }[]>`
      SELECT id, status FROM jobs WHERE id = ANY(${jobIds}::text[])
    `
    if (rows.length === jobIds.length && rows.every(row => row.status === status)) return
    await new Promise(resolvePromise => setTimeout(resolvePromise, 25))
  }
  throw new Error(`Timed out waiting for jobs to become ${status}: ${jobIds.join(', ')}`)
}

async function runDocker(args: string[]): Promise<string> {
  const { stdout } = await execFile('docker', args, { cwd: process.cwd(), timeout: 30000 })
  return stdout.trim()
}

async function getVerifiedPostgresContainer(): Promise<string> {
  const project = process.env.INTEGRATION_COMPOSE_PROJECT
  if (!project) throw new Error('Integration Compose project identity is missing')
  const id = await runDocker([
    'compose', '-p', project, '-f', 'docker-compose.integration.yml', 'ps', '-q', 'postgres',
  ])
  if (!id) throw new Error('Isolated integration PostgreSQL container is not running')
  const inspect = JSON.parse(await runDocker(['inspect', id])) as Array<{
    Config: { Image: string; Labels: Record<string, string> }
    State: { Running: boolean }
    Mounts: Array<{ Type: string; Name: string; Destination: string }>
  }>
  const container = inspect[0]
  if (!container || !container.State.Running ||
    container.Config.Labels['com.docker.compose.project'] !== project ||
    container.Config.Labels['com.docker.compose.service'] !== 'postgres' ||
    container.Config.Labels['com.vantaq.test-fixture'] !== 'integration' ||
    container.Config.Image !== 'postgres:15-alpine') {
    throw new Error('Refusing to interrupt a container that is not the isolated Vantaq integration PostgreSQL service')
  }
  const dataVolume = container.Mounts.find(mount =>
    mount.Type === 'volume' && mount.Destination === '/var/lib/postgresql/data',
  )
  if (!dataVolume) throw new Error('Isolated PostgreSQL data volume was not found')
  const volume = JSON.parse(await runDocker(['volume', 'inspect', dataVolume.Name])) as Array<{
    Labels: Record<string, string>
  }>
  if (volume[0]?.Labels['com.docker.compose.project'] !== project ||
    volume[0]?.Labels['com.vantaq.test-fixture'] !== 'integration') {
    throw new Error('Refusing to interrupt PostgreSQL with an unverified data volume')
  }
  return id
}

async function stopPostgres(): Promise<void> {
  const id = await getVerifiedPostgresContainer()
  stoppedPostgresId = id
  await runDocker(['stop', '--time', '0', id])
}

async function restorePostgres(): Promise<void> {
  if (!stoppedPostgresId) return
  const id = stoppedPostgresId
  stoppedPostgresId = undefined
  await runDocker(['start', id])
  const deadline = Date.now() + 30000
  while (Date.now() < deadline) {
    try {
      await runDocker(['exec', id, 'pg_isready', '-U', 'vantaq_integration', '-d', 'vantaq_integration'])
      await prisma.$disconnect()
      await prisma.$connect()
      return
    } catch {
      await new Promise(resolvePromise => setTimeout(resolvePromise, 250))
    }
  }
  throw new Error('Isolated PostgreSQL did not become ready after restart')
}

afterEach(async () => {
  for (const releaseHandler of releaseHandlers.values()) releaseHandler()
  for (const worker of workerProcesses) {
    if (worker.child.exitCode === null && worker.child.signalCode === null) {
      worker.child.send('shutdown')
    }
  }
  await Promise.all(workerProcesses.map(async worker => {
    let deadline: NodeJS.Timeout
    const exited = await Promise.race([
      worker.exit.then(() => true),
      new Promise<boolean>(resolvePromise => {
        deadline = setTimeout(() => resolvePromise(false), 5000)
      }),
    ])
    clearTimeout(deadline!)
    if (!exited) await forceStop(worker)
  }))
  workerProcesses.length = 0
  await restorePostgres()
  if (controlServer) {
    await new Promise<void>(resolvePromise => controlServer!.close(() => resolvePromise()))
    controlServer = undefined
  }
  for (const waiter of startWaiters) clearTimeout(waiter.timer)
  startWaiters.length = 0
  startEvents.length = 0
  attemptsByJob.clear()
  activeByJob.clear()
  activeHandlers = 0
  releaseHandlers.clear()
  maxConcurrentHandlers = 0
  autoRelease = false
})

describe('isolated separate-process worker reliability', () => {
  it('lets competing processes claim distinct jobs and shut down gracefully', async () => {
    controlServerUrl = await startControlServer()
    const jobIds = Array.from({ length: 8 }, () => `process-${randomUUID()}`)
    for (const id of jobIds) await enqueueProbe(id)

    const first = startWorker('process-worker-a', controlServerUrl)
    const second = startWorker('process-worker-b', controlServerUrl)
    await waitForStarts(() => startEvents.length >= 4, 'four concurrent worker handlers')

    const activeEvents = startEvents.slice(0, 4)
    expect(new Set(activeEvents.map(event => event.jobId)).size).toBe(activeEvents.length)
    expect(maxConcurrentHandlers).toBeGreaterThan(1)
    expect(Math.max(...activeByJob.values())).toBe(1)

    for (const event of [...startEvents]) await release(event.jobId, event.attempt)
    autoRelease = true
    await waitForStarts(() => startEvents.length >= jobIds.length, 'all jobs to enter real worker handlers')
    await waitForJobs(jobIds, 'COMPLETED')
    await stopGracefully(first)
    await stopGracefully(second)

    const attempts = await prisma.$queryRaw<{ job_id: string; count: bigint }[]>`
      SELECT job_id, COUNT(*) AS count FROM job_attempts
      WHERE job_id = ANY(${jobIds}::text[]) GROUP BY job_id
    `
    expect(attempts).toHaveLength(jobIds.length)
    expect(attempts.every(row => Number(row.count) === 1)).toBe(true)
  }, 60000)

  it('recovers after a forced process crash and fences the restarted worker', async () => {
    controlServerUrl = await startControlServer()
    const jobId = `crash-${randomUUID()}`
    await enqueueProbe(jobId)

    const crashed = startWorker('restarted-worker', controlServerUrl)
    await waitForStarts(() => attemptsByJob.get(jobId) === 1, 'first process attempt')
    await forceStop(crashed)

    const active = await prisma.$queryRaw<{ status: string; generation: number }[]>`
      SELECT status, generation FROM jobs WHERE id = ${jobId}
    `
    expect(active[0]).toEqual({ status: 'ACTIVE', generation: 1 })

    await prisma.$executeRaw`
      UPDATE jobs SET lease_expires_at = NOW() - INTERVAL '1 second' WHERE id = ${jobId}
    `
    expect((await recoverStalledJobs()).recovered).toBe(1)

    const restarted = startWorker('restarted-worker', controlServerUrl)
    await waitForStarts(() => attemptsByJob.get(jobId) === 2, 'restarted process reclaim')
    await release(jobId, 2)
    await waitForJobs([jobId], 'COMPLETED')
    await stopGracefully(restarted)

    const history = await prisma.$queryRaw<{
      attempt_number: number
      generation: number
      status: string
    }[]>`
      SELECT attempt_number, generation, status FROM job_attempts
      WHERE job_id = ${jobId} ORDER BY attempt_number
    `
    expect(history).toEqual([
      { attempt_number: 1, generation: 1, status: 'LEASE_EXPIRED' },
      { attempt_number: 2, generation: 2, status: 'COMPLETED' },
    ])
  }, 60000)

  it('survives PostgreSQL interruption while processing and recovers after reconnect', async () => {
    controlServerUrl = await startControlServer()
    const jobId = `postgres-outage-${randomUUID()}`
    await enqueueProbe(jobId)
    const worker = startWorker('postgres-outage-worker', controlServerUrl)
    await waitForStarts(() => attemptsByJob.get(jobId) === 1, 'job processing before PostgreSQL outage')

    await stopPostgres()
    await waitForOutput(worker, `Lease renewal failed for ${jobId}`)
    await release(jobId, 1)
    await waitForOutput(worker, `Complete job error:`)
    await restorePostgres()
    autoRelease = true

    const stillActive = await prisma.$queryRaw<{ status: string; generation: number; result: unknown }[]>`
      SELECT status, generation, result FROM jobs WHERE id = ${jobId}
    `
    expect(stillActive[0]).toEqual({ status: 'ACTIVE', generation: 1, result: null })
    await prisma.$executeRaw`
      UPDATE jobs SET lease_expires_at = NOW() - INTERVAL '1 second' WHERE id = ${jobId}
    `
    expect((await recoverStalledJobs()).recovered).toBe(1)
    await waitForStarts(() => attemptsByJob.get(jobId) === 2, 'job retry after PostgreSQL recovery')
    await waitForJobs([jobId], 'COMPLETED')
    await stopGracefully(worker)

    const attempts = await prisma.$queryRaw<{ attempt_number: number; status: string }[]>`
      SELECT attempt_number, status FROM job_attempts
      WHERE job_id = ${jobId} ORDER BY attempt_number
    `
    expect(attempts).toEqual([
      { attempt_number: 1, status: 'LEASE_EXPIRED' },
      { attempt_number: 2, status: 'COMPLETED' },
    ])
  }, 90000)
})
