import { Router } from 'express'
import { parseBearerToken } from '../middleware/auth'
import { getWebSession } from '../services/webSessions.service'
import { ClientOnboardingError, createClient, getClientCoverageOptions, listClients } from '../services/clients.service'

const router = Router()

// Use a validated browser session, never the generic local-development fallback.
router.use(async (request, response, next) => {
  response.setHeader('Cache-Control', 'no-store')
  const token = parseBearerToken(request.get('authorization') ?? '')
  if (!token) return response.status(401).json({ error: 'Sign in to continue.' })
  try {
    const session = await getWebSession(token)
    if (!session) return response.status(401).json({ error: 'Sign in to continue.' })
    if (!session.user.isSuperadmin) return response.status(403).json({ error: 'Only superadmins can onboard clients.' })
    response.locals.superadminId = session.user.id
    next()
  } catch {
    return response.status(503).json({ error: 'Unable to validate the admin session.' })
  }
})

router.get('/options', (_request, response) => response.json(getClientCoverageOptions()))
router.get('/', async (_request, response) => {
  try { return response.json({ data: await listClients() }) }
  catch (error) {
    return response.status(error instanceof ClientOnboardingError ? error.status : 503)
      .json({ error: error instanceof ClientOnboardingError ? error.message : 'Unable to load clients. Check database migrations.' })
  }
})
router.post('/', async (request, response) => {
  try { return response.status(201).json(await createClient(request.body, response.locals.superadminId)) }
  catch (error) {
    return response.status(error instanceof ClientOnboardingError ? error.status : 503)
      .json({ error: error instanceof ClientOnboardingError ? error.message : 'Unable to create client. Check database migrations and try again.' })
  }
})

export default router
