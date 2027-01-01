import { Router } from 'express'
import { acceptClientInvitation, inspectClientInvitation, InvitationError } from '../services/invitations.service'

const router = Router()
const attempts = new Map<string, { count: number; resetAt: number }>()
router.use((request, response, next) => {
  response.setHeader('Cache-Control', 'no-store')
  response.setHeader('Referrer-Policy', 'no-referrer')
  const now = Date.now()
  for (const [ip, entry] of attempts) if (entry.resetAt <= now) attempts.delete(ip)
  const ip = request.ip ?? request.socket.remoteAddress ?? 'unknown'
  let entry = attempts.get(ip)
  if (!entry) {
    if (attempts.size >= 1000) return response.status(429).json({ error: 'Too many invitation requests. Try again later.' })
    entry = { count: 0, resetAt: now + 60_000 }; attempts.set(ip, entry)
  }
  if (++entry.count > 30) {
    response.setHeader('Retry-After', String(Math.max(1, Math.ceil((entry.resetAt - now) / 1000))))
    return response.status(429).json({ error: 'Too many invitation requests. Try again later.' })
  }
  next()
})
router.post('/inspect', async (request, response) => {
  try { return response.json(await inspectClientInvitation(request.body?.token)) }
  catch (error) { return response.status(error instanceof InvitationError ? error.status : 503).json({ error: error instanceof InvitationError ? error.message : 'Invitation service is unavailable. Please try again.' }) }
})
router.post('/accept', async (request, response) => {
  try { return response.json(await acceptClientInvitation(request.body?.token, request.body?.password)) }
  catch (error) { return response.status(error instanceof InvitationError ? error.status : 503).json({ error: error instanceof InvitationError ? error.message : 'Unable to activate this account. Please try again.' }) }
})
export default router
