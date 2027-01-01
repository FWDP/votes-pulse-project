import assert from 'node:assert/strict'
import test from 'node:test'
import type { AddressInfo } from 'node:net'
import bcrypt from 'bcryptjs'
import express from 'express'
import { storedSessionToken } from '../src/services/sessionTokens'
import { Pool } from 'pg'

// Never connect to a real DB or let dotenv discover credentials.
process.env.DATABASE_URL = 'postgres://unused.invalid/web-auth-test'
process.env.NODE_ENV = 'production'
process.env.MOBILE_AUTH_PROTOTYPE_ONLY = 'true'
process.env.WEB_DEV_PASSWORD = 'not-the-database-password'
const sessions = new Map<string, { user_id: string; expires_at: string }>()
const hash = await bcrypt.hash('database-password', 4)
const user = { id: 'db-user', username: 'analyst', email: 'analyst@example.test', display_name: 'Database Analyst',
  password_hash: hash, status: 'active', tenant_id: 'tenant-db', role: 'viewer', workspace_ids: ['workspace-db'],
  license_tier: 'city-district-municipality', coverage_scope: 'locality', coverage_value: 'Marilao', coverage_code: '0301411000' }
let broken = false
// Only persistence is replaced. HTTP router, bcrypt, token creation and validation are real.
Pool.prototype.query = (async (sql: string, params: unknown[] = []) => {
  if (broken) throw new Error('database unavailable: secret diagnostic')
  if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return { rows: [], rowCount: 0 }
  if (sql.startsWith('SELECT id, password_hash, status FROM users')) return { rows: params[0] === user.id ? [{ ...user }] : [] }
  if (sql.includes('INSERT INTO sessions')) {
    sessions.set(String(params[0]), { user_id: String(params[1]), expires_at: String(params[2]) })
    return { rows: [], rowCount: 1 }
  }
  if (sql.includes('DELETE FROM sessions')) {
    sessions.delete(String(params[0])); return { rows: [], rowCount: 1 }
  }
  if (sql.includes('FROM sessions')) {
    assert.match(sql, /u\.status\s*=\s*'active'/)
    assert.match(sql, /s\.expires_at\s*>\s*now\(\)/)
    const session = sessions.get(String(params[0]))
    return { rows: session && user.status === 'active' && Date.parse(session.expires_at) > Date.now() ? [{ ...user, ...session }] : [] }
  }
  assert.match(sql, /lower\(u\.username\)/)
  assert.match(sql, /u\.status\s*=\s*'active'/)
  return { rows: params[0] === user.username && user.status === 'active' ? [{ ...user }] : [] }
}) as typeof Pool.prototype.query
Pool.prototype.connect = (async () => ({
  query: (sql: string, params?: unknown[]) => (Pool.prototype.query as any)(sql, params),
  release: () => undefined,
})) as unknown as typeof Pool.prototype.connect
const { default: application } = await import('../src/app')
const app = express()
const { requireSession } = await import('../src/middleware/auth')
app.get('/api/web-auth-probe', requireSession, (request, response) => response.json((request as import('../src/middleware/auth').AuthRequest).auth?.user))
app.use(application)

test('database web auth always uses bcrypt, persists mobile tokens, and revokes despite prototype mode', async () => {
  const server = app.listen(0, '127.0.0.1')
  await new Promise<void>(resolve => server.once('listening', resolve))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/auth/session`
  const login = (username: string, password: string) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password, role: 'superadmin', id: 'forged' }) })
  try {
    assert.equal((await login('analyst', 'not-the-database-password')).status, 401)
    assert.equal((await login('unknown', 'database-password')).status, 401)
    const response = await login('  ANALYST ', 'database-password')
    assert.equal(response.status, 200)
    const session = await response.json()
    assert.match(session.token, /^mobile-/)
    assert.equal(session.user.id, 'db-user')
    assert.equal(session.user.username, 'analyst')
    assert.equal(session.user.isSuperadmin, false)
    assert.equal(session.user.coverageCode, '0301411000')
    assert.equal(sessions.has(storedSessionToken(session.token)), true)
    assert.equal(sessions.has(session.token), false)
    const headers = { authorization: `Bearer ${session.token}` }
    const protectedResponse = await fetch(url.replace('/auth/session', '/web-auth-probe'), { headers })
    assert.equal(protectedResponse.status, 200)
    assert.equal((await protectedResponse.json()).id, 'db-user')
    const current = await fetch(url, { headers })
    assert.equal(current.status, 200)
    assert.deepEqual(await current.json(), session)
    const stored = sessions.get(storedSessionToken(session.token))!
    stored.expires_at = new Date(0).toISOString()
    assert.equal((await fetch(url, { headers })).status, 401)
    stored.expires_at = session.expiresAt
    const savedHash = user.password_hash
    user.password_hash = ''
    assert.equal((await login('analyst', 'database-password')).status, 401)
    user.password_hash = savedHash
    user.status = 'inactive'
    assert.equal((await login('analyst', 'database-password')).status, 401)
    assert.equal((await fetch(url, { headers })).status, 401)
    user.status = 'active'
    broken = true
    const failure = await login('analyst', 'database-password')
    assert.equal(failure.status, 503)
    assert.doesNotMatch(await failure.text(), /secret diagnostic/)
    assert.equal((await fetch(url, { headers })).status, 503)
    broken = false
    assert.equal((await fetch(url, { method: 'DELETE', headers })).status, 204)
    assert.equal(sessions.has(storedSessionToken(session.token)), false)
    assert.equal((await fetch(url, { headers })).status, 401)
  } finally {
    broken = false
    user.status = 'active'
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    const { close } = await import('../src/db')
    await close()
  }
})
