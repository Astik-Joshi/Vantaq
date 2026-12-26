import 'dotenv/config'
import { resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { prisma } from '../lib/prisma'
import { redisClient } from '../lib/redis'
import { registerJobHandler, startWorker } from './worker'

const workerConfig = {
  id: process.env.WORKER_ID || `worker-${randomUUID()}`,
  name: process.env.WORKER_NAME || 'vantaq-worker',
  concurrency: Number(process.env.WORKER_CONCURRENCY || 4),
  heartbeatInterval: Number(process.env.WORKER_HEARTBEAT_INTERVAL || 10000),
  pollInterval: Number(process.env.WORKER_POLL_INTERVAL || 1000),
  projectId: process.env.WORKER_PROJECT_ID,
  processId: String(process.pid),
}

async function main(): Promise<void> {
  const shutdownController = new AbortController()
  const onMessage = (message: unknown) => {
    if (message === 'shutdown') shutdownController.abort()
  }
  process.on('message', onMessage)
  try {
    const handlerModulePath = process.env.WORKER_HANDLER_MODULE
    if (handlerModulePath) {
      const handlerModule = require(resolve(handlerModulePath)) as {
        registerJobHandlers?: (register: typeof registerJobHandler) => void
      }
      if (typeof handlerModule.registerJobHandlers !== 'function') {
        throw new Error('WORKER_HANDLER_MODULE must export registerJobHandlers(registerJobHandler)')
      }
      handlerModule.registerJobHandlers(registerJobHandler)
    }

    await startWorker({ ...workerConfig, signal: shutdownController.signal })
  } finally {
    process.off('message', onMessage)
    await prisma.$disconnect()
    if (redisClient?.isOpen) await redisClient.quit()
  }
}

void main().catch(error => {
  console.error('Worker startup failed:', error)
  process.exitCode = 1
})
