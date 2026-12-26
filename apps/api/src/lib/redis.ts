import { createClient } from 'redis'

const globalState = globalThis as typeof globalThis & { redis?: ReturnType<typeof createClient> }

export const redisClient = globalState.redis ?? (
  process.env.REDIS_URL && process.env.NODE_ENV !== 'test'
    ? createClient({ url: process.env.REDIS_URL })
    : undefined
)

if (redisClient && !globalState.redis) {
  globalState.redis = redisClient
  redisClient.on('error', error => console.error('Redis client error:', error.message))
  void redisClient.connect().catch(error => {
    console.error('Redis connection failed:', error instanceof Error ? error.message : String(error))
  })
}
