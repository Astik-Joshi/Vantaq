import { createRequire } from 'node:module'
import { cpus, platform, release, totalmem } from 'node:os'
import { createServer } from 'node:http'
import { fork } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import { writeFile } from 'node:fs/promises'

process.env.NODE_ENV = 'development'
process.env.DATABASE_URL = process.env.INTEGRATION_DATABASE_URL ?? process.env.DATABASE_URL
process.env.REDIS_URL = process.env.INTEGRATION_REDIS_URL ?? process.env.REDIS_URL
if (!process.env.DATABASE_URL || !process.env.REDIS_URL) {
  throw new Error('Benchmark database and Redis URLs are required')
}
const require = createRequire(import.meta.url)
const { prisma } = require('../dist/lib/prisma.js')
const { claimNextJob, enqueueJob, recoverStalledJobs } = require('../dist/jobs/queueCoordinator.js')
const { redisClient } = require('../dist/lib/redis.js')

const database = new URL(process.env.DATABASE_URL)
const redis = new URL(process.env.REDIS_URL)
if (database.hostname !== '127.0.0.1' || database.port !== '55432' ||
  database.pathname !== '/vantaq_integration' || redis.hostname !== '127.0.0.1' ||
  redis.port !== '56379') {
  throw new Error('Refusing to benchmark anything except the isolated Vantaq integration services')
}

const workloads = [
  { name: 'small', jobs: 100, workers: 2, concurrency: 1, workMs: 5, retryEvery: 10 },
  { name: 'medium', jobs: 500, workers: 4, concurrency: 2, workMs: 5, retryEvery: 10 },
  { name: 'large', jobs: 1500, workers: 4, concurrency: 4, workMs: 2, retryEvery: 20 },
]
const allResults = []
let controlServer

function percentile(samples, percentileValue) {
  if (!samples.length) return null
  const sorted = [...samples].sort((a, b) => a - b)
  return Number(sorted[Math.min(sorted.length - 1, Math.ceil(percentileValue * sorted.length) - 1)].toFixed(3))
}

function summarize(samples) {
  return {
    p50: percentile(samples, 0.5),
    p95: percentile(samples, 0.95),
    p99: percentile(samples, 0.99),
    samples: samples.length,
  }
}

function waitForText(worker, text) {
  if (worker.output.includes(text)) return Promise.resolve()
  return new Promise((resolvePromise, reject) => {
    const timer = setTimeout(() => reject(new Error(`Worker startup timed out: ${text}`)), 15000)
    const check = () => {
      if (!worker.output.includes(text)) return
      clearTimeout(timer)
      worker.child.stdout.off('data', check)
      worker.child.stderr.off('data', check)
      resolvePromise()
    }
    worker.child.stdout.on('data', check)
    worker.child.stderr.on('data', check)
  })
}

function startControlServer() {
  const startsByJob = new Map()
  const startedEvents = []
  const startTimes = new Map()
  const executionLatencies = []
  const endToEndLatencies = []
  const completionEvents = []
  const activityEvents = []
  let activeHandlers = 0
  let maxActiveHandlers = 0
  const submittedAt = new Map()
  const completedJobs = new Set()
  let signalCompletion
  const completionSignal = new Promise(resolvePromise => { signalCompletion = resolvePromise })

  controlServer = createServer((request, response) => {
    const chunks = []
    request.on('data', chunk => chunks.push(chunk))
    request.on('end', () => {
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {}
      const url = new URL(request.url ?? '/', 'http://localhost')
      if (request.method === 'POST' && url.pathname === '/start') {
        const attempt = (startsByJob.get(body.jobId) ?? 0) + 1
        startsByJob.set(body.jobId, attempt)
        const timestamp = performance.now()
        startTimes.set(`${body.jobId}:${attempt}`, timestamp)
        startedEvents.push({ jobId: body.jobId, attempt, timestamp })
        activeHandlers++
        maxActiveHandlers = Math.max(maxActiveHandlers, activeHandlers)
        activityEvents.push({ timestamp, delta: 1 })
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(JSON.stringify({
          attempt,
          workMs: Number(body.payload?.workMs ?? 0),
          fail: Boolean(body.payload?.retryOnce) && attempt === 1,
        }))
        return
      }
      if (request.method === 'POST' && url.pathname === '/finish') {
        const timestamp = performance.now()
        activeHandlers--
        activityEvents.push({ timestamp, delta: -1 })
        const attempt = startsByJob.get(body.jobId)
        const startedAt = startTimes.get(`${body.jobId}:${attempt}`)
        if (startedAt !== undefined) executionLatencies.push(timestamp - startedAt)
        completionEvents.push({ jobId: body.jobId, attempt, outcome: body.outcome, timestamp })
        if (body.outcome === 'completed' && !completedJobs.has(body.jobId)) {
          completedJobs.add(body.jobId)
          const submitted = submittedAt.get(body.jobId)
          if (submitted !== undefined) endToEndLatencies.push(timestamp - submitted)
          if (completedJobs.size === submittedAt.size) signalCompletion()
        }
        response.writeHead(204).end()
        return
      }
      response.writeHead(404).end()
    })
  })

  return new Promise((resolvePromise, reject) => {
    controlServer.once('error', reject)
    controlServer.listen(0, '127.0.0.1', () => {
      const address = controlServer.address()
      if (!address || typeof address === 'string') {
        reject(new Error('Benchmark control server failed to bind'))
        return
      }
      resolvePromise({
        url: `http://127.0.0.1:${address.port}`,
        startsByJob,
        startedEvents,
        executionLatencies,
        endToEndLatencies,
        completionEvents,
        activityEvents,
        completedJobs,
        submittedAt,
        completionSignal,
        get maxActiveHandlers() { return maxActiveHandlers },
      })
    })
  })
}

async function submitInBatches(items, batchSize, callback) {
  for (let index = 0; index < items.length; index += batchSize) {
    await Promise.all(items.slice(index, index + batchSize).map((item, offset) => callback(item, index + offset)))
  }
}

async function waitForCompleted(workload, state, timeoutMs = 180000) {
  let timeout
  try {
    await Promise.race([
      state.completionSignal,
      new Promise((_, reject) => {
        timeout = setTimeout(() => reject(new Error(
          `Benchmark timed out with ${state.completedJobs.size}/${workload.jobs} jobs complete`,
        )), timeoutMs)
      }),
    ])
  } finally {
    clearTimeout(timeout)
  }
  const deadline = Date.now() + 15000
  let finalStatuses = []
  let activeJobs = []
  while (Date.now() < deadline) {
    const statuses = await prisma.$queryRaw`
      SELECT status, COUNT(*) AS count FROM jobs
      WHERE id = ANY(${workload.jobIds}::text[]) GROUP BY status
    `
    finalStatuses = statuses.map(row => ({ status: row.status, count: Number(row.count) }))
    if (statuses.length === 1 && statuses[0].status === 'COMPLETED' &&
      Number(statuses[0].count) === workload.jobs) return
    const activeRows = await prisma.$queryRaw`
      SELECT id, current_worker_id, generation, current_attempt
      FROM jobs WHERE id = ANY(${workload.jobIds}::text[]) AND status = 'ACTIVE'
    `
    activeJobs = await Promise.all(activeRows.map(async row => ({
      ...row,
      redisDetail: await redisClient.hGetAll(`job_queue:details:${row.id}`),
    })))
    await new Promise(resolvePromise => setTimeout(resolvePromise, 25))
  }
  throw new Error(`Handlers returned but PostgreSQL did not confirm every benchmark job as completed: ${JSON.stringify({ finalStatuses, activeJobs })}`)
}

async function runWorkload(config, runId) {
  const jobIds = Array.from({ length: config.jobs }, () => `bench-${randomUUID()}`)
  const workerEntrypoint = resolve('apps/api/dist/jobs/workerEntrypoint.js')
  const handlerModule = resolve('apps/api/benchmarks/benchmarkWorker.cjs')
  const workers = []
  const state = await startControlServer()
  const startedAtIso = new Date().toISOString()
  const runConfig = { ...config, jobIds }

  try {
    for (let index = 0; index < config.workers; index++) {
      const workerId = `bench-${config.name}-${index}-${runId}`
      const child = fork(workerEntrypoint, [], {
        cwd: process.cwd(),
        env: {
          ...process.env,
          NODE_ENV: 'development',
          WORKER_ID: workerId,
          WORKER_NAME: workerId,
          WORKER_CONCURRENCY: String(config.concurrency),
          WORKER_HEARTBEAT_INTERVAL: '10000',
          WORKER_POLL_INTERVAL: '25',
          WORKER_HANDLER_MODULE: handlerModule,
          BENCHMARK_CONTROL_URL: state.url,
        },
        stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      })
      const worker = { child, output: '', exit: new Promise(resolvePromise => {
        child.once('exit', (code, signal) => resolvePromise({ code, signal }))
      }) }
      child.stdout.on('data', data => { worker.output += data.toString() })
      child.stderr.on('data', data => { worker.output += data.toString() })
      workers.push(worker)
      await waitForText(worker, `Worker ${workerId} (${workerId}) starting`)
    }

    const submissionsStarted = performance.now()
    await submitInBatches(jobIds, 25, async (id, index) => {
      state.submittedAt.set(id, performance.now())
      await enqueueJob({
        id,
        type: 'benchmark-job',
        priority: 'NORMAL',
        payload: {
          workMs: config.workMs,
          retryOnce: config.retryEvery > 0 && index % config.retryEvery === 0,
        },
        idempotencyKey: `${runId}:${config.name}:${index}`,
        submittedBy: `benchmark-${runId}`,
        maxAttempts: 2,
      })
    })
    const submissionMs = performance.now() - submissionsStarted
    await waitForCompleted(runConfig, state)
    const completedAt = performance.now()

    const queueWaitRows = await prisma.$queryRaw`
      SELECT EXTRACT(EPOCH FROM (a.started_at - j.created_at)) * 1000 AS latency_ms
      FROM job_attempts a JOIN jobs j ON j.id = a.job_id
      WHERE j.id = ANY(${jobIds}::text[]) AND a.attempt_number = 1
    `
    const queueWaitMs = queueWaitRows.map(row => Number(row.latency_ms))
    const retryOverheadMs = state.startedEvents
      .filter(event => event.attempt > 1)
      .map(event => {
        const previousFailure = state.completionEvents.find(completion =>
          completion.jobId === event.jobId &&
          completion.attempt === event.attempt - 1 &&
          completion.outcome === 'failed',
        )
        return previousFailure ? event.timestamp - previousFailure.timestamp : null
      })
      .filter(value => value !== null)
    const attemptRows = await prisma.$queryRaw`
      SELECT status, COUNT(*) AS count FROM job_attempts
      WHERE job_id = ANY(${jobIds}::text[]) GROUP BY status
    `
    const totalAttempts = attemptRows.reduce((total, row) => total + Number(row.count), 0)
    const failedAttempts = attemptRows
      .filter(row => row.status === 'FAILED' || row.status === 'RETRYING')
      .reduce((total, row) => total + Number(row.count), 0)
    const startTimes = state.startedEvents.map(event => event.timestamp)
    const firstStartedAt = Math.min(...startTimes)
    const lastStartedAt = Math.max(...startTimes)
    const handlerElapsedSeconds = Math.max(0.001, (completedAt - firstStartedAt) / 1000)
    const claimWindowSeconds = Math.max(0.001, (lastStartedAt - firstStartedAt) / 1000)
    const activity = [...state.activityEvents].sort((a, b) => a.timestamp - b.timestamp)
    const firstActivityAt = activity.find(event => event.delta === 1)?.timestamp ?? completedAt
    let active = 0
    let utilizedHandlerMs = 0
    let previousTimestamp = activity[0]?.timestamp ?? firstActivityAt
    for (const event of activity) {
      utilizedHandlerMs += active * (event.timestamp - previousTimestamp)
      active += event.delta
      previousTimestamp = event.timestamp
    }
    utilizedHandlerMs += active * (completedAt - previousTimestamp)
    const capacity = config.workers * config.concurrency

    const result = {
      workload: {
        name: config.name,
        jobCount: config.jobs,
        workerProcesses: config.workers,
        concurrencyPerWorker: config.concurrency,
        handlerWorkMs: config.workMs,
        retryEvery: config.retryEvery,
        submittedAt: startedAtIso,
      },
      throughput: {
        submissionsPerSecond: Number((config.jobs / (submissionMs / 1000)).toFixed(2)),
        claimsPerSecond: Number((totalAttempts / claimWindowSeconds).toFixed(2)),
        completedJobsPerSecond: Number((config.jobs / handlerElapsedSeconds).toFixed(2)),
      },
      latencyMs: {
        queueWait: summarize(queueWaitMs),
        execution: summarize(state.executionLatencies),
        endToEnd: summarize(state.endToEndLatencies),
        retryOverhead: summarize(retryOverheadMs),
      },
      reliability: {
        attemptCount: totalAttempts,
        failedAttempts,
        retryRate: Number(((totalAttempts - config.jobs) / config.jobs).toFixed(4)),
        handlerErrorRate: Number((failedAttempts / totalAttempts).toFixed(4)),
      },
      workers: {
        configuredCapacity: capacity,
        observedMaxConcurrentHandlers: state.maxActiveHandlers,
        utilization: Number((utilizedHandlerMs / ((completedAt - firstActivityAt) * capacity)).toFixed(4)),
      },
      raw: {
        queueWaitMs,
        executionMs: state.executionLatencies,
        endToEndMs: state.endToEndLatencies,
        starts: state.startedEvents.filter(event => event.attempt === 1).length,
        completionEvents: state.completionEvents.length,
      },
    }
    return result
  } catch (error) {
    const workerErrors = workers.flatMap(worker =>
      worker.output.split(/\r?\n/).filter(line => /error|not accepted|failed/i.test(line)).slice(-20),
    )
    if (workerErrors.length) console.error('Benchmark worker diagnostics:', workerErrors)
    throw error
  } finally {
    for (const worker of workers) {
      if (worker.child.exitCode === null && worker.child.signalCode === null) worker.child.send('shutdown')
    }
    for (const worker of workers) {
      let timeout
      try {
        await Promise.race([
          worker.exit,
          new Promise((_, reject) => {
            timeout = setTimeout(() => reject(new Error(
              `Benchmark worker ${worker.child.pid} failed to stop`,
            )), 15000)
          }),
        ])
      } finally {
        clearTimeout(timeout)
      }
    }
    await prisma.$executeRaw`DELETE FROM jobs WHERE id = ANY(${jobIds}::text[])`
    await redisClient.flushDb()
    if (controlServer) {
      await new Promise(resolvePromise => controlServer.close(() => resolvePromise()))
      controlServer = undefined
    }
  }
}

async function runRecoveryBenchmark(runId) {
  const sampleCount = 5
  const jobsPerSample = 100
  const durationsMs = []
  const jobIds = []

  try {
    for (let sample = 0; sample < sampleCount; sample++) {
      const sampleJobIds = Array.from({ length: jobsPerSample }, () => `bench-recovery-${randomUUID()}`)
      jobIds.push(...sampleJobIds)
      await submitInBatches(sampleJobIds, 25, id => enqueueJob({
        id,
        type: 'benchmark-recovery',
        priority: 'NORMAL',
        payload: {},
        idempotencyKey: `${runId}:recovery:${id}`,
        submittedBy: `benchmark-${runId}`,
        maxAttempts: 2,
      }))
      const sampleJobSet = new Set(sampleJobIds)
      const claimedIds = []
      for (let index = 0; index < jobsPerSample; index++) {
        const claimed = await claimNextJob(undefined, `bench-recovery-${sample}`)
        if (!claimed.jobId) throw new Error('Recovery benchmark could not claim all queued jobs')
        claimedIds.push(claimed.jobId)
      }
      const unexpectedIds = claimedIds.filter(id => !sampleJobSet.has(id))
      const duplicateCount = jobsPerSample - new Set(claimedIds).size
      if (unexpectedIds.length || duplicateCount) {
        throw new Error(`Recovery benchmark claimed duplicate/out-of-sample jobs: ${JSON.stringify({
          unexpectedIds: unexpectedIds.slice(0, 5),
          duplicateCount,
          claimedCount: claimedIds.length,
        })}`)
      }
      const expiredCount = await prisma.$executeRaw`
        UPDATE jobs SET lease_expires_at = NOW() - INTERVAL '1 second'
        WHERE id = ANY(${sampleJobIds}::text[]) AND status = 'ACTIVE'
      `
      if (Number(expiredCount) !== jobsPerSample) {
        throw new Error(`Recovery benchmark expected ${jobsPerSample} active jobs, expired ${Number(expiredCount)}`)
      }

      const started = performance.now()
      const recovered = await recoverStalledJobs()
      const elapsed = performance.now() - started
      if (recovered.recovered !== jobsPerSample) {
        const remaining = await prisma.$queryRaw`
          SELECT id, status, lease_expires_at, lease_expires_at <= NOW() AS expired
          FROM jobs WHERE id = ANY(${sampleJobIds}::text[])
        `
        throw new Error(`Recovery benchmark expected ${jobsPerSample} recoveries, received ${recovered.recovered}: ${JSON.stringify(remaining)}`)
      }
      durationsMs.push(elapsed)
      await redisClient.flushDb()
    }

    return {
      workload: { samples: sampleCount, expiredJobsPerSample: jobsPerSample },
      recoveryLatencyMs: summarize(durationsMs),
      recoveredJobsPerSecond: Number((jobsPerSample / (percentile(durationsMs, 0.5) / 1000)).toFixed(2)),
      raw: { sampleDurationsMs: durationsMs },
    }
  } finally {
    if (jobIds.length) {
      await prisma.$executeRaw`DELETE FROM jobs WHERE id = ANY(${jobIds}::text[])`
    }
    await redisClient.flushDb()
  }
}

async function main() {
  const redisDeadline = Date.now() + 15000
  while (!redisClient?.isReady && Date.now() < redisDeadline) {
    await new Promise(resolvePromise => setTimeout(resolvePromise, 50))
  }
  if (!redisClient?.isReady) throw new Error('Isolated Redis did not become ready for benchmarks')
  const runId = randomUUID()
  for (const workload of workloads) {
    allResults.push(await runWorkload(workload, runId))
  }
  const recovery = await runRecoveryBenchmark(runId)
  const report = {
    generatedAt: new Date().toISOString(),
    environment: {
      os: `${platform()} ${release()}`,
      cpuModel: cpus()[0]?.model ?? 'unknown',
      logicalCpuCount: cpus().length,
      memoryGiB: Number((totalmem() / 1024 ** 3).toFixed(2)),
      nodeVersion: process.version,
      postgres: '15-alpine',
      redis: '7-alpine',
      deliverySemantics: 'at-least-once; benchmark handlers are idempotent by job ID',
    },
    results: allResults,
    recovery,
  }
  const outputPath = resolve(process.argv[2] ?? 'apps/api/benchmarks/results.json')
  await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  console.log(JSON.stringify(report, null, 2))
}

try {
  await main()
} finally {
  await prisma.$disconnect()
  if (redisClient?.isOpen) await redisClient.quit()
}
