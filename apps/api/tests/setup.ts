import 'dotenv/config'
import { beforeAll, afterAll, vi } from 'vitest'
import { prisma } from '../src/lib/prisma'

// Track if database is available
let dbAvailable = Boolean(process.env.DATABASE_URL)

// Global test setup
beforeAll(async () => {
  // Ensure database connection only if DATABASE_URL is set
  if (process.env.DATABASE_URL) {
    try {
      await prisma.$connect()
      dbAvailable = true
    } catch (error) {
      console.warn('Database connection failed, tests requiring DB will be skipped:', error)
      dbAvailable = false
    }
  }
})

// Global test teardown
afterAll(async () => {
  // Close database connection only if connected
  if (dbAvailable) {
    await prisma.$disconnect()
  }
})

// Export dbAvailable for use in other test files
export { dbAvailable }