import { Router } from 'express'
import { createRateLimiter } from '../middleware/security'
import { acceptClientInvitation, inspectClientInvitation, InvitationError } from '../services/invitations.service'

const router = Router()

router.use((request, response, next) => {
  response.setHeader('Cache-Control', 'no-store')
  response.setHeader('Referrer-Policy', 'no-referrer')
  next()
})
router.use(createRateLimiter(30,60_000,1000,'invitations'))
router.post('/inspect', async (request, response) => {
  try { return response.json(await inspectClientInvitation(request.body?.token)) }
  catch (error) { return response.status(error instanceof InvitationError ? error.status : 503).json({ error: error instanceof InvitationError ? error.message : 'Invitation service is unavailable. Please try again.' }) }
})
router.post('/accept', async (request, response) => {
  try { return response.json(await acceptClientInvitation(request.body?.token, request.body?.password)) }
  catch (error) { return response.status(error instanceof InvitationError ? error.status : 503).json({ error: error instanceof InvitationError ? error.message : 'Unable to activate this account. Please try again.' }) }
})
export default router
