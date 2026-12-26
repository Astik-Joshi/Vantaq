import { describe, it, expect } from 'vitest'
import {
  AppError,
  NotFoundError,
  BadRequestError,
  UnauthorizedError,
  ConflictError,
  ForbiddenError,
  getStatusCode,
  getErrorMessage,
} from '../src/types/errors'

describe('Error Classes', () => {
  describe('AppError', () => {
    it('creates an error with message and default status code 500', () => {
      const error = new AppError('Something went wrong')

      expect(error).toBeInstanceOf(Error)
      expect(error).toBeInstanceOf(AppError)
      expect(error.message).toBe('Something went wrong')
      expect(error.name).toBe('AppError')
      expect(error.statusCode).toBe(500)
    })

    it('creates an error with custom status code', () => {
      const error = new AppError('Custom error message', 403)

      expect(error.message).toBe('Custom error message')
      expect(error.name).toBe('AppError')
      expect(error.statusCode).toBe(403)
    })

    it('has correct prototype chain for instanceof checks', () => {
      const error = new AppError('Test', 400)

      expect(error instanceof AppError).toBe(true)
      expect(error instanceof Error).toBe(true)
    })

    it('has proper stack trace', () => {
      const error = new AppError('Stack test', 500)

      expect(error.stack).toBeDefined()
      expect(error.stack).toContain('AppError')
    })
  })

  describe('NotFoundError', () => {
    it('creates a 404 error with default message', () => {
      const error = new NotFoundError()

      expect(error).toBeInstanceOf(Error)
      expect(error).toBeInstanceOf(AppError)
      expect(error).toBeInstanceOf(NotFoundError)
      expect(error.message).toBe('Resource not found')
      expect(error.name).toBe('NotFoundError')
      expect(error.statusCode).toBe(404)
    })

    it('creates a 404 error with custom message', () => {
      const error = new NotFoundError('User not found')

      expect(error.message).toBe('User not found')
      expect(error.statusCode).toBe(404)
    })

    it('has correct prototype chain for instanceof checks', () => {
      const error = new NotFoundError()

      expect(error instanceof NotFoundError).toBe(true)
      expect(error instanceof AppError).toBe(true)
      expect(error instanceof Error).toBe(true)
    })
  })

  describe('BadRequestError', () => {
    it('creates a 400 error with default message', () => {
      const error = new BadRequestError()

      expect(error).toBeInstanceOf(BadRequestError)
      expect(error.message).toBe('Bad request')
      expect(error.name).toBe('BadRequestError')
      expect(error.statusCode).toBe(400)
    })

    it('creates a 400 error with custom message', () => {
      const error = new BadRequestError('Invalid email format')

      expect(error.message).toBe('Invalid email format')
      expect(error.statusCode).toBe(400)
    })

    it('has correct prototype chain for instanceof checks', () => {
      const error = new BadRequestError()

      expect(error instanceof BadRequestError).toBe(true)
      expect(error instanceof AppError).toBe(true)
      expect(error instanceof Error).toBe(true)
    })
  })

  describe('UnauthorizedError', () => {
    it('creates a 401 error with default message', () => {
      const error = new UnauthorizedError()

      expect(error).toBeInstanceOf(UnauthorizedError)
      expect(error.message).toBe('Unauthorized')
      expect(error.name).toBe('UnauthorizedError')
      expect(error.statusCode).toBe(401)
    })

    it('creates a 401 error with custom message', () => {
      const error = new UnauthorizedError('Token expired')

      expect(error.message).toBe('Token expired')
      expect(error.statusCode).toBe(401)
    })

    it('has correct prototype chain for instanceof checks', () => {
      const error = new UnauthorizedError()

      expect(error instanceof UnauthorizedError).toBe(true)
      expect(error instanceof AppError).toBe(true)
      expect(error instanceof Error).toBe(true)
    })
  })

  describe('ConflictError', () => {
    it('creates a 409 error with default message', () => {
      const error = new ConflictError()

      expect(error).toBeInstanceOf(ConflictError)
      expect(error.message).toBe('Conflict')
      expect(error.name).toBe('ConflictError')
      expect(error.statusCode).toBe(409)
    })

    it('creates a 409 error with custom message', () => {
      const error = new ConflictError('User already exists')

      expect(error.message).toBe('User already exists')
      expect(error.statusCode).toBe(409)
    })

    it('has correct prototype chain for instanceof checks', () => {
      const error = new ConflictError()

      expect(error instanceof ConflictError).toBe(true)
      expect(error instanceof AppError).toBe(true)
      expect(error instanceof Error).toBe(true)
    })
  })

  describe('ForbiddenError', () => {
    it('creates a 403 error with default message', () => {
      const error = new ForbiddenError()

      expect(error).toBeInstanceOf(ForbiddenError)
      expect(error.message).toBe('Forbidden')
      expect(error.name).toBe('ForbiddenError')
      expect(error.statusCode).toBe(403)
    })

    it('creates a 403 error with custom message', () => {
      const error = new ForbiddenError('Insufficient permissions')

      expect(error.message).toBe('Insufficient permissions')
      expect(error.statusCode).toBe(403)
    })

    it('has correct prototype chain for instanceof checks', () => {
      const error = new ForbiddenError()

      expect(error instanceof ForbiddenError).toBe(true)
      expect(error instanceof AppError).toBe(true)
      expect(error instanceof Error).toBe(true)
    })
  })
})

describe('Error Helper Functions', () => {
  describe('getStatusCode', () => {
    it('returns status code from AppError instance', () => {
      const error = new NotFoundError()
      expect(getStatusCode(error)).toBe(404)
    })

    it('returns status code from BadRequestError instance', () => {
      const error = new BadRequestError()
      expect(getStatusCode(error)).toBe(400)
    })

    it('returns status code from UnauthorizedError instance', () => {
      const error = new UnauthorizedError()
      expect(getStatusCode(error)).toBe(401)
    })

    it('returns status code from ForbiddenError instance', () => {
      const error = new ForbiddenError()
      expect(getStatusCode(error)).toBe(403)
    })

    it('returns status code from ConflictError instance', () => {
      const error = new ConflictError()
      expect(getStatusCode(error)).toBe(409)
    })

    it('returns 500 for regular Error instances', () => {
      const error = new Error('Generic error')
      expect(getStatusCode(error)).toBe(500)
    })

    it('returns 500 for unknown values', () => {
      expect(getStatusCode(null)).toBe(500)
      expect(getStatusCode(undefined)).toBe(500)
      expect(getStatusCode({})).toBe(500)
      expect(getStatusCode('string')).toBe(500)
      expect(getStatusCode(123)).toBe(500)
    })

    it('extracts status code from error with statusCode property', () => {
      const error: any = new Error('Custom error')
      error.statusCode = 403
      expect(getStatusCode(error)).toBe(403)
    })

    it('returns 500 when error has statusCode but it is falsy', () => {
      const error: any = new Error('Falsy statusCode')
      error.statusCode = 0
      expect(getStatusCode(error)).toBe(500)
    })
  })

  describe('getErrorMessage', () => {
    it('returns message from Error instance', () => {
      const error = new Error('Test error message')
      expect(getErrorMessage(error)).toBe('Test error message')
    })

    it('returns message from AppError instance', () => {
      const error = new AppError('App error message', 400)
      expect(getErrorMessage(error)).toBe('App error message')
    })

    it('returns message from custom error instances', () => {
      const errors = [
        new NotFoundError('Not found'),
        new BadRequestError('Bad request'),
        new UnauthorizedError('Unauthorized'),
        new ForbiddenError('Forbidden'),
        new ConflictError('Conflict'),
      ]

      errors.forEach(error => {
        expect(getErrorMessage(error)).toBe(error.message)
      })
    })

    it('returns fallback message for non-Error values', () => {
      expect(getErrorMessage(null)).toBe('An unexpected error occurred')
      expect(getErrorMessage(undefined)).toBe('An unexpected error occurred')
      expect(getErrorMessage({})).toBe('An unexpected error occurred')
      expect(getErrorMessage([])).toBe('An unexpected error occurred')
      expect(getErrorMessage('string')).toBe('An unexpected error occurred')
      expect(getErrorMessage(123)).toBe('An unexpected error occurred')
    })
  })
})

describe('Error Hierarchy', () => {
  it('allows catching specific error types', () => {
    const errors = [
      new AppError('app error', 500),
      new NotFoundError('not found'),
      new BadRequestError('bad request'),
      new UnauthorizedError('unauthorized'),
      new ForbiddenError('forbidden'),
      new ConflictError('conflict'),
    ]

    const results: { type: string; handled: boolean }[] = []

    errors.forEach(error => {
      if (error instanceof UnauthorizedError) {
        results.push({ type: 'UnauthorizedError', handled: false })
      } else if (error instanceof ForbiddenError) {
        results.push({ type: 'ForbiddenError', handled: false })
      } else if (error instanceof ConflictError) {
        results.push({ type: 'ConflictError', handled: false })
      } else if (error instanceof NotFoundError) {
        results.push({ type: 'NotFoundError', handled: false })
      } else if (error instanceof BadRequestError) {
        results.push({ type: 'BadRequestError', handled: false })
      } else if (error instanceof AppError) {
        results.push({ type: 'AppError', handled: false })
      } else {
        results.push({ type: 'unknown', handled: true })
      }
    })

    expect(results).toHaveLength(6)
    expect(results.every(r => !r.handled)).toBe(true)
  })

  it('allows type narrowing in catch blocks', () => {
    const handleError = (error: unknown): string => {
      if (error instanceof AppError) {
        return `AppError: ${error.message} (status: ${error.statusCode})`
      }
      if (error instanceof Error) {
        return `Error: ${error.message}`
      }
      return 'Unknown error'
    }

    expect(handleError(new AppError('test', 400))).toBe('AppError: test (status: 400)')
    expect(handleError(new Error('generic'))).toBe('Error: generic')
    expect(handleError('string')).toBe('Unknown error')
  })
})

describe('Error Serialization', () => {
  it('can be serialized to JSON with error details', () => {
    const error = new NotFoundError('User not found')
    const serialized = JSON.parse(JSON.stringify(error, Object.getOwnPropertyNames(error)))

    expect(serialized.message).toBe('User not found')
    expect(serialized.name).toBe('NotFoundError')
    expect(serialized.statusCode).toBe(404)
  })

  it('handles errors thrown in async functions correctly', async () => {
    const throwError = async (): Promise<void> => {
      throw new BadRequestError('Validation failed')
    }

    await expect(throwError()).rejects.toThrow(BadRequestError)
    await expect(throwError()).rejects.toThrow('Validation failed')
  })
})