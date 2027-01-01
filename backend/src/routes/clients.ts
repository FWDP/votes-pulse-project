import { Router } from 'express'
import { parseBearerToken } from '../middleware/auth'
import { getWebSession } from '../services/webSessions.service'
import { ClientOnboardingError, createClient, getClientCoverageOptions, listClients, updateClientCoverage, updateClientStatus } from '../services/clients.service'
import { InvitationError, resendClientInvitation } from '../services/invitations.service'
import { createRateLimiter } from '../middleware/security'

const router = Router()

// Use a validated browser session, never the generic local-development fallback.
router.use(async (request, response, next) => {
  response.setHeader('Cache-Control', 'no-store')
  const token = parseBearerToken(request.get('authorization') ?? '')
  if (!token) return response.status(401).json({ error: 'Sign in to continue.' })
  try {
    const session = await getWebSession(token)
    if (!session) return response.status(401).json({ error: 'Sign in to continue.' })
    if (!session.user.isSuperadmin) return response.status(403).json({ error: 'Only superadmins can manage clients.' })
    response.locals.superadminId = session.user.id
    next()
  } catch {
    return response.status(503).json({ error: 'Unable to validate the admin session.' })
  }
})

const mutationLimit = createRateLimiter(30)
router.use((request, response, next) => ['GET', 'HEAD', 'OPTIONS'].includes(request.method) ? next() : mutationLimit(request, response, next))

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

router.post('/:clientId/invitation', async (request, response) => {
  try {
    const invitation = await resendClientInvitation(String(request.params.clientId), response.locals.superadminId)
    return response.json(invitation)
  } catch (error) {
    if (error instanceof InvitationError && error.status === 429) response.setHeader('Retry-After', '60')
    return response.status(error instanceof InvitationError ? error.status : 503)
      .json({ error: error instanceof InvitationError ? error.message : 'Unable to resend the invitation. Please try again.' })
  }
})

for (const [path, update] of [['coverage', updateClientCoverage], ['status', updateClientStatus]] as const) {
  router.patch(`/:clientId/${path}`, async (request, response) => {
    try { return response.json(await update(String(request.params.clientId), request.body)) }
    catch (error) {
      return response.status(error instanceof ClientOnboardingError ? error.status : 503)
        .json({ error: error instanceof ClientOnboardingError ? error.message : 'Unable to update this client. Please try again.' })
    }
  })
}

export default router
