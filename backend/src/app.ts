import express from 'express'
import cors from 'cors'
import path from 'path'

import geographyRouter from './routes/geography'
import adminRouter from './routes/admin'
import dashboardRouter from './routes/dashboard'
import reportsRouter from './routes/reports'
import electionsRouter from './routes/elections'
import mobileRouter from './routes/mobile'
import authRouter from './routes/auth'
import { dbEnabled, query } from './db'
import { cloudUploads, objectStorage } from './services/objectStorage.service'
import { createRateLimiter, RequestValidationError, safeErrorHandler, securityHeaders } from './middleware/security'

const app = express()
const distPath = path.resolve(process.cwd(), 'dist')

app.disable('x-powered-by')
// Forwarded headers are ignored unless the operator explicitly trusts the local proxy.
app.set('trust proxy', process.env.VERCEL ? 1 : process.env.TRUST_PROXY === 'loopback' ? 'loopback' : false)
app.use(securityHeaders)
app.use('/api', createRateLimiter(300))
app.use(express.json({ limit: '128kb', strict: true }))

const defaultDevOrigins = 'http://votes-pulse.local,http://votes-pulse.localhost,http://votes.local,http://localhost:5173,http://127.0.0.1:5173'
const deploymentOrigins = [process.env.PUBLIC_APP_URL, process.env.VERCEL_URL && `https://${process.env.VERCEL_URL}`, process.env.VERCEL_PROJECT_PRODUCTION_URL && `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`].filter(Boolean)
const corsOrigins = (process.env.CORS_ORIGIN || defaultDevOrigins)
    .split(',')
    .map(s => s.trim())
    .filter(Boolean).concat(deploymentOrigins as string[])
const corsOptions: cors.CorsOptions = {
    origin: (origin, callback) => {
        // allow non-browser requests like curl (no origin)
        if (!origin) return callback(null, true)
        if (corsOrigins.indexOf(origin) !== -1) return callback(null, true)
        return callback(new RequestValidationError('Origin is not allowed.', 403))
    },
    credentials: true,
}

app.use(cors(corsOptions))

app.get('/api/health', (_request, response) => {
    response.json({
        ok: true,
        service: 'votes-backend',
        now: new Date().toISOString(),
    })
})

app.get('/api/readiness', async (_request, response) => {
    let ready = false
    if (dbEnabled) { try { await query('SELECT 1'); ready = true } catch { /* No database diagnostics in the public response. */ } }
    const database = ready ? 'available' : dbEnabled ? 'unavailable' : 'unconfigured'
    let storage = 'local'
    if (cloudUploads()) { try { objectStorage(); storage = 'configured' } catch { storage = 'unconfigured' } }
    else if (process.env.VERCEL) storage = 'unconfigured'
    ready = ready && storage !== 'unconfigured'
    return response.status(ready ? 200 : 503).json({ ready, database, storage })
})

app.use(
    '/api/geography',
    geographyRouter,
)

app.use('/api/admin', adminRouter)
app.use('/api/dashboard', dashboardRouter)
app.use('/api/reports', reportsRouter)
app.use('/api/elections', electionsRouter)
app.use('/api/mobile', mobileRouter)
app.use('/api/auth', authRouter)
app.use('/api', (_request, response) => response.status(404).json({ error: 'API route not found.' }))

if (!process.env.VERCEL) app.use(express.static(distPath))

app.get(/^(?!\/api\/).*$/, (_request, response) => {
    response.sendFile(path.join(distPath, 'index.html'))
})
app.use(safeErrorHandler)

export default app
