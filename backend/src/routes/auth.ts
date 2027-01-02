import { Router } from 'express'
import { parseBearerToken } from '../middleware/auth'
import { createWebSession, getWebSession, revokeWebSession, WebAuthenticationError } from '../services/webSessions.service'
import invitationsRouter from './invitations'
import { createRateLimiter } from '../middleware/security'

const router = Router()
router.use('/invitations', invitationsRouter)
router.use((_request, response, next) => {
  response.setHeader('Cache-Control', 'no-store')
  next()
})

router.post('/session', createRateLimiter(20,60_000,1000,'web-login'), async (request, response) => {
  const username = typeof request.body?.username === 'string' ? request.body.username.trim() : ''
  const password = typeof request.body?.password === 'string' ? request.body.password : ''
  if (!username || !password || username.length > 160 || password.length > 1024) {
    return response.status(400).json({ error: 'Username and password are required (maximum 160 and 1024 characters).' })
  }
  try {
    return response.json(await createWebSession(username, password))
  } catch (error) {
    const status = error instanceof WebAuthenticationError ? error.status : 503
    const message = error instanceof WebAuthenticationError ? error.message : 'Unable to sign in.'
    return response.status(status).json({ error: message })
  }
})

router.get('/session', async (request, response) => {
  const token = parseBearerToken(request.get('authorization') ?? '')
  if (!token) return response.status(401).json({ error: 'Unauthorized' })
  try {
    const session = await getWebSession(token)
    return session ? response.json(session) : response.status(401).json({ error: 'Unauthorized' })
  } catch {
    return response.status(503).json({ error: 'Unable to validate session.' })
  }
})

router.delete('/session', async (request, response) => {
  const token = parseBearerToken(request.get('authorization') ?? '')
  if (!token) return response.status(401).json({ error: 'Unauthorized' })
  try {
    if (!await getWebSession(token)) return response.status(401).json({ error: 'Unauthorized' })
    await revokeWebSession(token)
    return response.status(204).send()
  } catch {
    return response.status(503).json({ error: 'Unable to revoke session.' })
  }
})

export default router
