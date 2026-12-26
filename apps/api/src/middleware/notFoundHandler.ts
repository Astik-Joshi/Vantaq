import { Request, Response, NextFunction } from 'express'

// 404 handler - send consistent API error response
export const notFoundHandler = (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  const error = new Error('Not Found')
  ;(error as any).statusCode = 404
  res.status(404).json({
    success: false,
    error: 'Not Found'
  })
}

export default notFoundHandler