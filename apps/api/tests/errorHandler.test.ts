import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { errorHandler, notFoundHandler, rateLimiter } from '../src/middleware/errorHandler'

// Mock express Request, Response, NextFunction
interface MockRequest {
  path: string
  method: string
  originalUrl: string
}

interface MockResponse {
  status: ReturnType<typeof vi.fn>
  json: ReturnType<typeof vi.fn>
}

let mockReq: MockRequest
let mockRes: MockResponse
let mockNext: ReturnType<typeof vi.fn>

beforeEach(() => {
  mockReq = {
    path: '/api/test',
    method: 'GET',
    originalUrl: '/api/test',
  }

  mockRes = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
  }

  mockNext = vi.fn()
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('errorHandler middleware', () => {
  it('handles AppError with correct status code and message', async () => {
    const error = new Error('Test error')
    ;(error as any).statusCode = 400

    await errorHandler(error, mockReq as any, mockRes as any, mockNext)

    expect(mockRes.status).toHaveBeenCalledWith(400)
    expect(mockRes.json).toHaveBeenCalledWith({
      success: false,
      error: 'Test error',
    })
  })

  it('handles 404 errors', async () => {
    const error = new Error('Not found')
    ;(error as any).statusCode = 404

    await errorHandler(error, mockReq as any, mockRes as any, mockNext)

    expect(mockRes.status).toHaveBeenCalledWith(404)
    expect(mockRes.json).toHaveBeenCalled()
    const callArgs = mockRes.json.mock.calls[0][0]
    expect(callArgs.success).toBe(false)
    expect(callArgs.error).toBe('Not found')
  })

  it('handles 500 internal server errors by default', async () => {
    const error = new Error('Server error')

    await errorHandler(error, mockReq as any, mockRes as any, mockNext)

    expect(mockRes.status).toHaveBeenCalledWith(500)
    expect(mockRes.json).toHaveBeenCalledWith({
      success: false,
      error: 'Server error',
    })
  })

  it('handles errors without message', async () => {
    const error = new Error()

    await errorHandler(error, mockReq as any, mockRes as any, mockNext)

    expect(mockRes.json).toHaveBeenCalledWith({
      success: false,
      error: 'Internal Server Error',
    })
  })

  it('includes stack trace in development mode', async () => {
    const originalEnv = process.env.NODE_ENV
    process.env.NODE_ENV = 'development'

    const error = new Error('Dev error')

    await errorHandler(error, mockReq as any, mockRes as any, mockNext)

    const callArgs = mockRes.json.mock.calls[0][0]
    expect(callArgs.stack).toBeDefined()
    expect(callArgs.stack).toContain('Error: Dev error')

    process.env.NODE_ENV = originalEnv
  })

  it('does not include stack trace in production mode', async () => {
    const originalEnv = process.env.NODE_ENV
    process.env.NODE_ENV = 'production'

    const error = new Error('Prod error')

    await errorHandler(error, mockReq as any, mockRes as any, mockNext)

    const callArgs = mockRes.json.mock.calls[0][0]
    expect(callArgs.stack).toBeUndefined()

    process.env.NODE_ENV = originalEnv
  })

  it('logs error details to console', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation()

    const error = new Error('Logged error')

    await errorHandler(error, mockReq as any, mockRes as any, mockNext)

    expect(consoleSpy).toHaveBeenCalledWith(
      expect.stringContaining('[Error]'),
      expect.objectContaining({
        path: '/api/test',
        method: 'GET',
      })
    )

    consoleSpy.mockRestore()
  })

  it('handles error with statusCode property (non-Error objects)', async () => {
    const error = {
      message: 'Custom error',
      statusCode: 403,
    }

    await errorHandler(error as unknown as Error, mockReq as any, mockRes as any, mockNext)

    expect(mockRes.status).toHaveBeenCalledWith(403)
    expect(mockRes.json).toHaveBeenCalledWith({
      success: false,
      error: 'Custom error',
    })
  })

  it('handles generic Error objects with default status', async () => {
    const error = new Error('Generic error')

    await errorHandler(error, mockReq as any, mockRes as any, mockNext)

    expect(mockRes.status).toHaveBeenCalledWith(500)
  })
})

describe('notFoundHandler', () => {
  it('returns 404 status code', () => {
    notFoundHandler(mockReq as any, mockRes as any)

    expect(mockRes.status).toHaveBeenCalledWith(404)
  })

  it('returns success false in response', () => {
    notFoundHandler(mockReq as any, mockRes as any)

    const callArgs = mockRes.json.mock.calls[0][0]
    expect(callArgs.success).toBe(false)
  })

  it('includes error message "Not Found"', () => {
    notFoundHandler(mockReq as any, mockRes as any)

    const callArgs = mockRes.json.mock.calls[0][0]
    expect(callArgs.error).toBe('Not Found')
  })

  it('includes request details in message', () => {
    mockReq.method = 'POST'
    mockReq.originalUrl = '/api/custom'

    notFoundHandler(mockReq as any, mockRes as any)

    const callArgs = mockRes.json.mock.calls[0][0]
    expect(callArgs.message).toContain('POST')
    expect(callArgs.message).toContain('/api/custom')
  })

  it('handles various HTTP methods', () => {
    const methods = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH']

    methods.forEach(method => {
      mockReq.method = method
      mockReq.originalUrl = '/test'
      mockRes.json.mockClear()

      notFoundHandler(mockReq as any, mockRes as any)

      const callArgs = mockRes.json.mock.calls[0][0]
      expect(callArgs.message).toContain(method)
    })
  })

  it('handles root path', () => {
    mockReq.originalUrl = '/'

    notFoundHandler(mockReq as any, mockRes as any)

    const callArgs = mockRes.json.mock.calls[0][0]
    expect(callArgs.message).toContain('/')
  })
})

describe('rateLimiter', () => {
  it('returns middleware function', () => {
    const middleware = rateLimiter({ windowMs: 60000, max: 100 })

    expect(typeof middleware).toBe('function')
  })

  it('calls next() by default (placeholder implementation)', () => {
    const middleware = rateLimiter()

    middleware(mockReq as any, mockRes as any, mockNext)

    expect(mockNext).toHaveBeenCalled()
  })

  it('accepts custom options', () => {
    const options = {
      windowMs: 60000,
      max: 50,
      message: 'Too many requests',
    }

    const middleware = rateLimiter(options)

    expect(typeof middleware).toBe('function')
  })

  it('accepts partial options', () => {
    const middleware = rateLimiter({ max: 10 })

    expect(typeof middleware).toBe('function')
  })

  it('works with default options', () => {
    const middleware = rateLimiter()
    middleware(mockReq as any, mockRes as any, mockNext)

    expect(mockNext).toHaveBeenCalled()
  })
})

describe('error handler integration', () => {
  it('preserves request object properties', async () => {
    mockReq.path = '/api/users'
    mockReq.method = 'POST'

    const error = new Error('Test')
    ;(error as any).statusCode = 400

    await errorHandler(error, mockReq as any, mockRes as any, mockNext)

    const callArgs = mockRes.json.mock.calls[0][0]
    expect(callArgs).toBeDefined()
  })

  it('handles deeply nested errors', async () => {
    const error = new Error('Nested error')
    error.stack = 'Error: Nested error\n    at Object.<anonymous> (test.js:10:5)'

    await errorHandler(error, mockReq as any, mockRes as any, mockNext)

    expect(mockRes.status).toHaveBeenCalled()
  })

  it('handles multiple concurrent error responses', async () => {
    const error = new Error('Concurrent error')
    ;(error as any).statusCode = 500

    // Simulate multiple error handlers being called
    await Promise.all([
      errorHandler(error, mockReq as any, mockRes as any, mockNext),
      errorHandler(error, mockReq as any, mockRes as any, mockNext),
    ])

    expect(mockRes.status).toHaveBeenCalledTimes(2)
  })
})