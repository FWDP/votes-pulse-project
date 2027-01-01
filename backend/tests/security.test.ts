import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { FieldReport } from '../../shared/fieldReports'

process.env.DATABASE_URL = ''
process.env.NODE_ENV = 'test'
process.env.FIELD_REPORTS_MEMORY_ONLY = 'true'
process.env.MOBILE_AUTH_PROTOTYPE_ONLY = 'false'
delete process.env.TRUST_PROXY
const { default: app } = await import('../src/app')
const { createDevelopmentMobileSession, createMobileSession } = await import('../src/services/mobileSessions.service')
const { createFieldReport, listFieldReports, clearMemoryFieldReports } = await import('../src/services/fieldReports.service')
const { uploadDirectory, uploadOwnerPrefix } = await import('../src/services/reportUploads.service')

async function withApi(run: (base: string) => Promise<void>) {
  const server = app.listen(0, '127.0.0.1')
  await new Promise<void>(resolve => server.once('listening', resolve))
  const address = server.address(); assert.ok(address && typeof address !== 'string')
  try { await run(`http://127.0.0.1:${address.port}`) }
  finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())) }
}
const session = (id: string, role: 'field-reporter' | 'field-coordinator' | 'superadmin' = 'field-reporter', workspaceId = 'security-workspace', tenantId = 'security-tenant') => createDevelopmentMobileSession({
  id, displayName: 'Same Display Name', email: `${id}@example.test`, role, tenantId, workspaceId,
  coverageLabel: 'Quezon City', coverageScope: 'locality', coverageCode: '1381300000',
  coverageAssignments: [{ id: '1381300000', label: 'Quezon City', regionCode: '1300000000' }],
})
const headers = (token: string) => ({ authorization: `Bearer ${token}` })

test('protected APIs require sessions in development and never trust a token supplied in a query', async () => {
  await withApi(async base => {
    for (const route of ['/api/admin/sessions', '/api/reports', '/api/reports/files/any.pdf', '/api/dashboard?start=2027-01-01&end=2027-01-31']) {
      assert.equal((await fetch(base + route)).status, 401)
      assert.equal((await fetch(base + route, { headers: { authorization: 'Bearer forged' } })).status, 401)
    }
    const user = session('no-scope', 'field-reporter', '')
    assert.equal((await fetch(base + '/api/reports', { headers: headers(user.token) })).status, 403)
    assert.equal((await fetch(base + '/api/reports?token=' + user.token)).status, 401)
  })
})

test('security headers, CORS and error handling do not reveal submitted data or stack traces', async () => {
  await withApi(async base => {
    const health = await fetch(base + '/api/health')
    assert.equal(health.status, 200)
    assert.equal(health.headers.get('x-powered-by'), null)
    assert.equal(health.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(health.headers.get('x-frame-options'), 'DENY')
    assert.match(health.headers.get('content-security-policy') ?? '', /script-src 'self'/)
    const forbidden = await fetch(base + '/api/health', { headers: { Origin: 'https://untrusted.invalid' } })
    assert.equal(forbidden.status, 403)
    assert.equal(forbidden.headers.get('access-control-allow-origin'), null)
    const malformed = await fetch(base + '/api/auth/session', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"password":"must-not-be-reflected"' })
    assert.equal(malformed.status, 400)
    assert.doesNotMatch(await malformed.text(), /must-not-be-reflected|SyntaxError|node_modules/)
    const oversized = await fetch(base + '/api/auth/session', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ data: 'x'.repeat(140_000) }) })
    assert.equal(oversized.status, 413)
    const missing = await fetch(base + '/api/not-a-route')
    assert.equal(missing.status, 404)
    assert.match(missing.headers.get('content-type') ?? '', /application\/json/)
  })
})

test('mobile prototype credentials and issued development tokens cannot authenticate in production', async () => {
  const user = session('development-user')
  const original = process.env.MOBILE_PROTOTYPE_PASSWORD
  process.env.MOBILE_AUTH_PROTOTYPE_ONLY = 'true'
  process.env.MOBILE_PROTOTYPE_PASSWORD = 'test-only-prototype-password'
  try {
    process.env.NODE_ENV = 'production'
    await assert.rejects(createMobileSession('superadmin@example.test', 'test-only-prototype-password'))
    await withApi(async base => {
      assert.equal((await fetch(base + '/api/reports', { headers: headers(user.token) })).status, 401)
      const login = await fetch(base + '/api/mobile/session', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
        email: 'superadmin@example.test', password: 'test-only-prototype-password', userId: 'forged-superadmin', displayName: 'Forged',
      }) })
      assert.equal(login.status, 401)
    })
    process.env.NODE_ENV = 'test'
    await assert.rejects(createMobileSession('not-allowlisted@example.test', 'test-only-prototype-password'))
    delete process.env.MOBILE_PROTOTYPE_PASSWORD
    await assert.rejects(createMobileSession('field@example.test', 'prototype'))
  } finally {
    process.env.NODE_ENV = 'test'; process.env.MOBILE_AUTH_PROTOTYPE_ONLY = 'false'
    if (original === undefined) delete process.env.MOBILE_PROTOTYPE_PASSWORD; else process.env.MOBILE_PROTOTYPE_PASSWORD = original
  }
})

test('client dashboard requests cannot escape assigned geographic or party-list coverage', async () => {
  const user = session('city-client')
  await withApi(async base => {
    const dashboard = base + '/api/dashboard?start=2027-01-01&end=2027-01-31'
    const own = await fetch(dashboard, { headers: headers(user.token) })
    assert.equal(own.status, 200)
    const data = await own.json()
    assert.equal(data.simulation, true)
    assert.deepEqual(data.areas.map((area: { id: string }) => area.id), ['1381300000'])
    assert.equal(own.headers.get('cache-control'), 'no-store')
    for (const query of ['&area=1380600000', '&coverageKind=region&coverageCodes=1300000000', '&coverageCodes=1381300000,1380600000', '&partyListIds=anything']) {
      assert.equal((await fetch(dashboard + query, { headers: headers(user.token) })).status, 403)
    }
    assert.equal((await fetch(base + '/api/dashboard?start=1900-01-01&end=2027-01-01', { headers: headers(user.token) })).status, 400)
  })
})

test('uploads validate type signatures, enforce per-report permissions, and clean up rejected files', async () => {
  const tenantId = `security-${randomUUID()}`
  const alice = session('alice', 'field-reporter', 'workspace', tenantId)
  const bob = session('bob', 'field-reporter', 'workspace', tenantId)
  const charlie = session('charlie', 'field-reporter', 'workspace', tenantId)
  const elsewhere = session('alice', 'field-reporter', 'other-workspace', tenantId)
  const alicePrefix = uploadOwnerPrefix(tenantId, 'workspace', 'alice')
  const upload = (base: string, bytes: string | Uint8Array, name: string, type: string) => {
    const form = new FormData(); form.append('attachments', new Blob([bytes as BlobPart], { type }), name)
    return fetch(base + '/api/reports/upload', { method: 'POST', headers: headers(alice.token), body: form })
  }
  try {
    await withApi(async base => {
      const before = (await fs.readdir(uploadDirectory)).filter(name => name.startsWith(alicePrefix))
      assert.equal((await upload(base, '<script>not-an-image</script>', 'fake.png', 'image/png')).status, 415)
      assert.equal((await upload(base, '%PDF-1.7\nfixture', 'bad.exe', 'application/pdf')).status, 415)
      assert.deepEqual((await fs.readdir(uploadDirectory)).filter(name => name.startsWith(alicePrefix)), before)
      const response = await upload(base, '%PDF-1.7\nsecurity-test-fixture', 'report.pdf', 'application/pdf')
      assert.equal(response.status, 200)
      const attachment = (await response.json()).files[0]
      assert.ok(attachment.storedName.startsWith(alicePrefix))
      assert.equal((await fetch(base + attachment.remoteUrl, { headers: headers(bob.token) })).status, 404)
      const own = await fetch(base + attachment.remoteUrl, { headers: headers(alice.token) })
      assert.equal(own.status, 200)
      assert.match(own.headers.get('content-disposition') ?? '', /^attachment/)
      const now = new Date().toISOString()
      const report: FieldReport = {
        id: 'client-id', clientId: 'upload-test', title: 'Security fixture', observation: 'A report used to verify access controls.', topic: 'Infrastructure & Roads',
        severity: 'low', evidenceType: 'document', status: 'queued', location: { label: 'Test location' },
        reporter: { id: 'alice', email: 'alice@example.test', displayName: 'Same Display Name' },
        recipient: { id: 'bob', email: 'bob@example.test', displayName: 'Same Display Name' }, assignedTo: 'Same Display Name',
        attachments: [{ id: attachment.id, kind: 'document', name: attachment.name, mimeType: attachment.mimeType, remoteUrl: attachment.remoteUrl, uploadStatus: 'uploaded' }],
        occurredAt: now, createdAt: now, updatedAt: now, sync: { state: 'queued', retryCount: 0 },
      }
      const stored = await createFieldReport({ tenantId, workspaceId: 'workspace' }, report)
      const submit = (token: string, body: unknown) => fetch(base + '/api/reports', {
        method: 'POST', headers: { ...headers(token), 'content-type': 'application/json' }, body: JSON.stringify(body),
      })
      const collision = await submit(charlie.token, { ...report, attachments: [], recipient: undefined })
      assert.equal(collision.status, 409)
      assert.ok(!(await collision.text()).includes(report.observation))
      const spoofedRecipient = await submit(charlie.token, { ...report, clientId: 'spoofed-recipient', attachments: [], recipient: { email: 'bob@example.test', displayName: 'Fake recipient' } })
      assert.equal(spoofedRecipient.status, 400)
      const noRecipient = await submit(charlie.token, { ...report, clientId: 'unassigned-fixture', attachments: [], recipient: undefined, assignedTo: 'Fake assignee' })
      assert.equal(noRecipient.status, 201)
      const ownCreated = (await noRecipient.json()).data
      assert.equal(ownCreated.assignedTo, undefined)
      assert.equal((await fetch(base + attachment.remoteUrl, { headers: headers(bob.token) })).status, 200)
      assert.equal((await fetch(base + attachment.remoteUrl, { headers: headers(charlie.token) })).status, 404)
      assert.equal((await fetch(base + attachment.remoteUrl, { headers: headers(elsewhere.token) })).status, 404)
      assert.deepEqual((await listFieldReports({ tenantId, workspaceId: 'workspace' }, { id: 'charlie', displayName: 'Same Display Name' })).map(report => report.id), [ownCreated.id])
      assert.equal((await fetch(base + `/api/reports/${stored.id}`, { method: 'PATCH', headers: { ...headers(bob.token), 'content-type': 'application/json' }, body: JSON.stringify({ status: 'verified' }) })).status, 403)
      assert.equal((await fetch(base + '/api/reports/recipients', { method: 'PUT', headers: { ...headers(bob.token), 'content-type': 'application/json' }, body: JSON.stringify({ accounts: [{ id: 'forged', displayName: 'Forged', email: 'forged@example.test', isSuperadmin: true }] }) })).status, 403)
      const symlink = alicePrefix + 'symlink.pdf'
      await fs.symlink(path.join(uploadDirectory, attachment.storedName), path.join(uploadDirectory, symlink))
      assert.equal((await fetch(base + '/api/reports/files/' + symlink, { headers: headers(alice.token) })).status, 404)
    })
  } finally {
    for (const name of await fs.readdir(uploadDirectory)) if (name.startsWith(alicePrefix)) await fs.unlink(path.join(uploadDirectory, name))
    clearMemoryFieldReports()
  }
})

test('mobile login rate limits cannot be bypassed with forwarded headers', async () => {
  await withApi(async base => {
    let limited = false
    for (let index = 0; index < 25; index++) {
      const response = await fetch(base + '/api/mobile/session', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `192.0.2.${index}` }, body: JSON.stringify({ email: 'unknown@example.test', password: 'incorrect' }) })
      if (response.status === 429) { limited = true; assert.ok(response.headers.get('retry-after')); break }
      assert.equal(response.status, 401)
    }
    assert.equal(limited, true)
  })
})
