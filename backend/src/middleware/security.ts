import type { ErrorRequestHandler, RequestHandler } from 'express'
import multer from 'multer'

export const contentSecurityPolicy = "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' data: blob:; font-src 'self' data: https://fonts.gstatic.com; connect-src 'self'"

export const securityHeaders: RequestHandler = (request, response, next) => {
  response.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': contentSecurityPolicy,
    'Permissions-Policy': 'camera=(self), microphone=(self), geolocation=(self), payment=(), usb=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
  })
  if (request.secure) response.setHeader('Strict-Transport-Security', 'max-age=31536000')
  next()
}

export function createRateLimiter(max: number, windowMs = 60_000, maxKeys = 10_000): RequestHandler {
  const entries = new Map<string, { count: number; resetAt: number }>()
  return (request, response, next) => {
    const now = Date.now()
    for (const [key, value] of entries) if (value.resetAt <= now) entries.delete(key)
    const key = request.ip ?? request.socket.remoteAddress ?? 'unknown'
    let entry = entries.get(key)
    if (!entry) {
      if (entries.size >= maxKeys) {
        response.setHeader('Retry-After', '60')
        return response.status(429).json({ error: 'Too many requests. Please try again later.' })
      }
      entry = { count: 0, resetAt: now + windowMs }; entries.set(key, entry)
    }
    if (++entry.count > max) {
      response.setHeader('Retry-After', String(Math.max(1, Math.ceil((entry.resetAt - now) / 1000))))
      return response.status(429).json({ error: 'Too many requests. Please try again later.' })
    }
    next()
  }
}

export class RequestValidationError extends Error {
  constructor(message: string, readonly status = 400) { super(message) }
}

export const safeErrorHandler: ErrorRequestHandler = (error, _request, response, next) => {
  if (response.headersSent) return next(error)
  if (error instanceof RequestValidationError) return response.status(error.status).json({ error: error.message })
  if (error instanceof multer.MulterError) {
    return response.status(error.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: 'Upload exceeds the allowed file size, count, or form limits.' })
  }
  if (error?.type === 'entity.too.large') return response.status(413).json({ error: 'Request body is too large.' })
  if (error?.type === 'entity.parse.failed') return response.status(400).json({ error: 'Invalid JSON request.' })
  return response.status(500).json({ error: 'Unable to process request.' })
}
