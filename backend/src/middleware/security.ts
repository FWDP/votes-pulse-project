import type { ErrorRequestHandler, RequestHandler } from 'express'
import multer from 'multer'
import { query } from '../db'
import { webContentSecurityPolicy } from '../../../shared/securityPolicy'

export const contentSecurityPolicy = webContentSecurityPolicy(process.env.VITE_API_BASE_URL, process.env.VITE_UPLOAD_ORIGIN)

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

export function createRateLimiter(max: number, windowMs = 60_000, maxKeys = 10_000, namespace = `limit-${max}-${windowMs}`): RequestHandler {
  const entries = new Map<string, { count: number; resetAt: number }>()
  return async (request, response, next) => {
    if (process.env.VERCEL) {
      try {
        const ip = String(request.headers['x-forwarded-for'] ?? request.ip ?? 'unknown').split(',')[0].trim().slice(0,128)
        const bucket = `${namespace}:${ip}`
        const { rows } = await query(`INSERT INTO api_rate_limits(bucket,hits,reset_at) VALUES($1,1,now()+$2*interval '1 millisecond')
          ON CONFLICT(bucket) DO UPDATE SET hits=CASE WHEN api_rate_limits.reset_at<=now() THEN 1 ELSE api_rate_limits.hits+1 END,
          reset_at=CASE WHEN api_rate_limits.reset_at<=now() THEN now()+$2*interval '1 millisecond' ELSE api_rate_limits.reset_at END
          RETURNING hits,reset_at`,[bucket,windowMs])
        if (rows[0].hits > max) {
          response.setHeader('Retry-After',String(Math.max(1,Math.ceil((new Date(rows[0].reset_at).getTime()-Date.now())/1000))))
          return response.status(429).json({error:'Too many requests. Please try again later.'})
        }
        if (rows[0].hits === 1) await query('DELETE FROM api_rate_limits WHERE bucket IN (SELECT bucket FROM api_rate_limits WHERE reset_at<now() LIMIT 100)')
        return next()
      } catch { return response.status(503).json({error:'Request protection is temporarily unavailable.'}) }
    }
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
