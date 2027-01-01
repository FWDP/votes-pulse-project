import assert from 'node:assert/strict'
import test from 'node:test'
import express from 'express'

process.env.DATABASE_URL = ''
const { buildInvitationEmail, emailInvitationsAvailable, invitationUrl } = await import('../src/services/invitationEmail.service')
const { validateClientOnboarding } = await import('../src/services/clients.service')
const { default: invitationsRouter } = await import('../src/routes/invitations')

test('email configuration fails closed and activation links use a fragment on the configured origin', () => {
  const names = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_SECURE', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_REQUIRE_TLS', 'EMAIL_FROM', 'PUBLIC_APP_URL']
  const original = Object.fromEntries(names.map(name => [name, process.env[name]]))
  try {
    names.forEach(name => delete process.env[name])
    assert.equal(emailInvitationsAvailable(), false)
    process.env.SMTP_HOST = 'smtp.example.test'; process.env.EMAIL_FROM = 'invite@example.test'; process.env.PUBLIC_APP_URL = 'https://votes.example.test'
    assert.equal(emailInvitationsAvailable(), true)
    const url = new URL(invitationUrl('test-token'))
    assert.equal(url.origin, 'https://votes.example.test')
    assert.equal(url.pathname, '/accept-invitation')
    assert.equal(url.search, '')
    assert.equal(url.hash, '#token=test-token')
    for (const origin of ['http://localhost:5173', 'http://127.0.0.1:5173', 'http://votes-pulse.local', 'http://votes-pulse.localhost', 'http://votes.local']) {
      process.env.PUBLIC_APP_URL = origin
      assert.equal(emailInvitationsAvailable(), true)
      assert.equal(new URL(invitationUrl('test-token')).origin, origin)
    }
    for (const origin of ['http://votes-pulse.local.example.test', 'http://unrelated.local', 'http://remote.example.test']) {
      process.env.PUBLIC_APP_URL = origin
      assert.equal(emailInvitationsAvailable(), false)
    }
    process.env.PUBLIC_APP_URL = 'http://remote.example.test'
    assert.equal(emailInvitationsAvailable(), false)
    process.env.PUBLIC_APP_URL = 'https://votes.example.test'
    process.env.SMTP_REQUIRE_TLS = 'false'
    assert.equal(emailInvitationsAvailable(), false)
    process.env.SMTP_HOST = '127.0.0.1'
    assert.equal(emailInvitationsAvailable(), true)
    process.env.SMTP_USER = 'user'
    assert.equal(emailInvitationsAvailable(), false)
  } finally { for (const name of names) { if (original[name] === undefined) delete process.env[name]; else process.env[name] = original[name] } }
})

test('invitation onboarding does not accept an administrator-chosen password', () => {
  const base = { clientName: 'Invited client', displayName: 'Admin', username: 'invited-admin', email: 'invite@example.test', coverageKind: 'region', coverageCodes: ['0300000000'], sendInvitation: true }
  assert.equal(validateClientOnboarding(base).password, undefined)
  assert.equal(validateClientOnboarding(base).sendInvitation, true)
  assert.throws(() => validateClientOnboarding({ ...base, password: 'never-email-this-password' }))
  assert.throws(() => validateClientOnboarding({ ...base, sendInvitation: 'true' }))
  assert.throws(() => validateClientOnboarding({ ...base, email: 'client@example.test,other' }))
})

test('email templates escape user-controlled HTML and never include a password', () => {
  const email = buildInvitationEmail({ clientName: '<script>bad()</script>', displayName: '<img src=x>', username: 'client', coverageLabel: 'One & Two', url: 'https://votes.example.test/accept-invitation#token=test', expiresAt: '2027-01-04T00:00:00Z' })
  assert.ok(email.text.includes('Username: client'))
  assert.ok(email.html.includes('&lt;script&gt;'))
  assert.ok(email.html.includes('One &amp; Two'))
  assert.ok(!email.html.includes('<script>'))
  assert.ok(!email.html.includes('<img'))
  assert.ok(!email.text.includes('Initial password:'))
})

test('public invitation endpoints reject malformed tokens and apply a request limit', async () => {
  const app = express(); app.use(express.json()); app.use('/invitations', invitationsRouter)
  const server = app.listen(0, '127.0.0.1')
  await new Promise<void>(resolve => server.once('listening', resolve))
  const address = server.address(); assert.ok(address && typeof address !== 'string')
  const url = `http://127.0.0.1:${address.port}/invitations`
  try {
    for (const endpoint of ['inspect', 'accept']) {
      const response = await fetch(`${url}/${endpoint}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: 'invalid', password: 'test-only-password' }) })
      assert.equal(response.status, 410)
      assert.equal(response.headers.get('cache-control'), 'no-store')
    }
    let limited = false
    for (let index = 0; index < 31; index++) {
      const response = await fetch(url + '/inspect', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
      if (response.status === 429) { limited = true; assert.ok(response.headers.get('retry-after')); break }
    }
    assert.equal(limited, true)
  } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())) }
})
