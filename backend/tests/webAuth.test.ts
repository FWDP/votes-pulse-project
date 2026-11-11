import assert from 'node:assert/strict'
import test from 'node:test'
import type { AddressInfo } from 'node:net'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import './webAuth.schema.test'

// Must precede dynamic backend imports: dotenv must not load a real database URL.
process.env.DATABASE_URL = ''
process.env.NODE_ENV = 'test'
process.env.WEB_DEV_PASSWORD = 'test-only-web-password'
const { default: app } = await import('../src/app')

test('web login normalizes usernames and returns a server-owned session usable by GET and DELETE', async () => {
  const server = app.listen(0, '127.0.0.1')
  await new Promise<void>(resolve => server.once('listening', resolve))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/auth/session`
  try {
    const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
      username: '  MaRiLaO  ', password: process.env.WEB_DEV_PASSWORD,
      id: 'forged', userId: 'forged', role: 'superadmin', isSuperadmin: true,
      user: { id: 'forged', licenseTier: 'national' },
    }) })
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    const session = await response.json()
    assert.match(session.token, /^dev-mobile-/)
    assert.ok(Date.parse(session.expiresAt) > Date.now())
    assert.equal(session.user.id, 'user-marilao-local')
    assert.equal(session.user.username, 'marilao')
    assert.equal(session.user.licenseTier, 'city-district-municipality')
    assert.equal(session.user.coverageCode, '0301411000')
    assert.equal(session.user.isSuperadmin, false)
    const headers = { authorization: `Bearer ${session.token}` }
    const current = await fetch(url, { headers })
    assert.equal(current.status, 200)
    assert.deepEqual(await current.json(), session)
    assert.equal((await fetch(url, { method: 'DELETE', headers })).status, 204)
    assert.equal((await fetch(url, { headers })).status, 401)
    assert.equal((await fetch(url, { method: 'DELETE', headers })).status, 401)
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  }
})

async function withSessionEndpoint(run: (url: string) => Promise<void>) {
  const server = app.listen(0, '127.0.0.1')
  await new Promise<void>(resolve => server.once('listening', resolve))
  try { await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/auth/session`) }
  finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())) }
}

const postLogin = (url: string, body: unknown) => fetch(url, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
})

test('rejects wrong passwords, unknown usernames, email logins and missing credentials', async () => {
  await withSessionEndpoint(async url => {
    for (const [body, status] of [
      [{ username: 'marilao', password: 'wrong' }, 401],
      [{ username: 'not-on-allowlist', password: process.env.WEB_DEV_PASSWORD }, 401],
      [{ username: 'marilao@example.test', password: process.env.WEB_DEV_PASSWORD }, 401],
      [{}, 400], [{ username: 'marilao' }, 400], [{ username: '  ', password: 'x' }, 400],
      [{ username: ['marilao'], password: 'x' }, 400],
    ] as const) assert.equal((await postLogin(url, body)).status, status)
  })
})

test('GET and DELETE reject missing, forged and malformed tokens without development fallback', async () => {
  await withSessionEndpoint(async url => {
    for (const method of ['GET', 'DELETE']) {
      for (const authorization of ['', 'Bearer nonexistent', 'Basic fake', 'Bearer  fake']) {
        assert.equal((await fetch(url, { method, headers: { authorization } })).status, 401)
      }
    }
  })
})

test('development password must be explicitly configured and production disables development login and tokens', async () => {
  await withSessionEndpoint(async url => {
    const password = process.env.WEB_DEV_PASSWORD!
    try {
      delete process.env.WEB_DEV_PASSWORD
      const missing = await postLogin(url, { username: 'marilao', password })
      assert.equal(missing.status, 503)
      assert.match((await missing.json()).error, /WEB_DEV_PASSWORD/)
      process.env.WEB_DEV_PASSWORD = password
      const session = await (await postLogin(url, { username: 'marilao', password })).json()
      process.env.NODE_ENV = 'production'
      process.env.MOBILE_AUTH_PROTOTYPE_ONLY = 'true'
      assert.equal((await postLogin(url, { username: 'marilao', password })).status, 401)
      assert.equal((await fetch(url, { headers: { authorization: `Bearer ${session.token}` } })).status, 401)
    } finally {
      process.env.NODE_ENV = 'test'
      process.env.WEB_DEV_PASSWORD = password
      delete process.env.MOBILE_AUTH_PROTOTYPE_ONLY
    }
  })
})

test('mobile prototype superadmin tokens cannot restore or revoke browser sessions', async () => {
  const { createMobileSession, revokeMobileSession } = await import('../src/services/mobileSessions.service')
  process.env.MOBILE_AUTH_PROTOTYPE_ONLY = 'true'
  process.env.MOBILE_PROTOTYPE_PASSWORD = 'mobile-test-password'
  const mobile = await createMobileSession('superadmin@example.test', 'mobile-test-password')
  try {
    await withSessionEndpoint(async url => {
      for (const method of ['GET', 'DELETE']) {
        assert.equal((await fetch(url, { method, headers: { authorization: `Bearer ${mobile.token}` } })).status, 401)
      }
    })
  } finally {
    await revokeMobileSession(mobile.token)
    delete process.env.MOBILE_AUTH_PROTOTYPE_ONLY
    delete process.env.MOBILE_PROTOTYPE_PASSWORD
  }
})

test('database-backed HTTP regressions run in an isolated process with fake persistence', () => {
  const result = spawnSync(process.execPath, ['--import', 'tsx', '--test', fileURLToPath(new URL('./webAuth.database.http.test.ts', import.meta.url))], {
    // Node's inherited test-worker marker suppresses nested --test execution.
    env: { ...process.env, NODE_TEST_CONTEXT: undefined },
    encoding: 'utf8', timeout: 30_000,
  })
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}\n${result.error ?? ''}`)
  assert.match(result.stdout, /database web auth always uses bcrypt/)
  assert.match(result.stdout, /(?:pass 1|# pass 1)/)
})

test('login attempts are rate limited by server IP, ignoring spoofed forwarded addresses', async () => {
  await withSessionEndpoint(async url => {
    let limited: Response | undefined
    for (let attempt = 0; attempt < 25; attempt++) {
      const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `192.0.2.${attempt}` }, body: JSON.stringify({ username: 'unknown', password: 'wrong' }) })
      if (response.status === 429) { limited = response; break }
      assert.equal(response.status, 401)
    }
    assert.ok(limited, 'expected bounded login attempts to return 429')
    assert.ok(Number(limited.headers.get('retry-after')) > 0)
  })
})
