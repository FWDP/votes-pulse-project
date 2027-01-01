import { Router } from 'express'

import { parseBearerToken, requireSession, type AuthRequest } from '../middleware/auth'
import { createRateLimiter } from '../middleware/security'
import {
    createMobileSession,
    revokeMobileSession,
} from '../services/mobileSessions.service'

const router = Router()
router.use((_request, response, next) => { response.setHeader('Cache-Control', 'no-store'); next() })

router.post('/session', createRateLimiter(20), async (request, response) => {
    const email = typeof request.body?.email === 'string' ? request.body.email : ''
    const password = typeof request.body?.password === 'string' ? request.body.password : ''
    if (!email || !password || email.length > 254 || password.length > 1024) return response.status(400).json({ error: 'Valid email and password are required.' })

    try {
        return response.json(await createMobileSession(email, password))
    } catch {
        return response.status(401).json({ error: 'Invalid email or password.' })
    }
})

router.delete('/session', requireSession, async (request: AuthRequest, response) => {
    const authorization = request.get('authorization') ?? ''
    const token = parseBearerToken(authorization)
    if (token) await revokeMobileSession(token)
    return response.status(204).send()
})

export default router
