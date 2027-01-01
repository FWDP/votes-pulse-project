import assert from 'node:assert/strict'
import test from 'node:test'
import express from 'express'

process.env.DATABASE_URL = ''
process.env.NODE_ENV = 'test'
process.env.WEB_DEV_PASSWORD = 'test-client-admin-password'
const { getClientCoverageOptions, validateClientOnboarding } = await import('../src/services/clients.service')
const { createWebSession } = await import('../src/services/webSessions.service')
const { default: router } = await import('../src/routes/clients')
const { default: adminRouter } = await import('../src/routes/admin')

const base = { clientName: 'New client', displayName: 'Client Admin', email: 'admin@client.test', username: 'client-admin', password: 'client-test-password' }

test('resolves supported client coverage from canonical records, ignoring privilege injection', () => {
  const regional = validateClientOnboarding({ ...base, username: '  CLIENT-admin  ', coverageKind: 'region', coverageCode: '0300000000', isSuperadmin: true, role: 'superadmin' })
  assert.equal(regional.username, 'client-admin')
  assert.equal(regional.coverageScope, 'region')
  assert.equal(regional.regionCode, '0300000000')
  assert.equal('isSuperadmin' in regional, false)
  const municipality = validateClientOnboarding({ ...base, coverageKind: 'locality', coverageCode: '0301411000' })
  assert.equal(municipality.provinceCode, '0301400000')
  const city = validateClientOnboarding({ ...base, coverageKind: 'locality', coverageCode: '0431200000' })
  assert.equal(city.provinceCode, null, 'independent cities do not inherit a province')
  const options = getClientCoverageOptions()
  assert.equal(options.localities.filter(unit => unit.regionCode === '1300000000').length, 17)
  const party = options.partyLists[0]
  const partyClient = validateClientOnboarding({ ...base, coverageKind: 'party-list', partyListId: party.id, electionYear: party.electionYear })
  assert.equal(partyClient.coverageScope, 'party-list')
  assert.equal(partyClient.coverageCode, null)
  assert.equal(partyClient.partyListId, party.id)
})

test('rejects invalid coverage, mismatched types, invalid credentials and bcrypt truncation', () => {
  for (const extra of [
    { coverageKind: 'region', coverageCode: '0301411000' },
    { coverageKind: 'locality', coverageCode: '0300000000' },
    { coverageKind: 'locality', coverageCode: 'unknown' },
    { coverageKind: 'national' },
    { coverageKind: 'party-list', partyListId: 'unknown', electionYear: 2025 },
    { coverageKind: 'party-list', partyListId: getClientCoverageOptions().partyLists[0].id, electionYear: 2027 },
    { coverageKind: 'region', coverageCode: '0300000000', partyListId: 'forged' },
    { coverageKind: 'region', coverageCode: '0300000000', password: 'short' },
    { coverageKind: 'region', coverageCode: '0300000000', password: 'é'.repeat(37) },
    { coverageKind: 'region', coverageCode: '0300000000', email: 'invalid' },
    { coverageKind: 'region', coverageCode: '0300000000', username: 'has spaces' },
  ]) assert.throws(() => validateClientOnboarding({ ...base, ...extra }))
})

test('onboarding API requires a real superadmin browser session even in development', async () => {
  const app = express(); app.use(express.json()); app.use('/clients', router); app.use('/admin', adminRouter)
  const server = app.listen(0, '127.0.0.1')
  await new Promise<void>(resolve => server.once('listening', resolve))
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const url = `http://127.0.0.1:${address.port}/clients`
  try {
    for (const path of ['', '/options']) {
      assert.equal((await fetch(url + path)).status, 401)
      assert.equal((await fetch(url + path, { headers: { authorization: 'Bearer forged' } })).status, 401)
    }
    const member = await createWebSession('marilao', process.env.WEB_DEV_PASSWORD!)
    const admin = await createWebSession('superadmin', process.env.WEB_DEV_PASSWORD!)
    const memberHeaders = { authorization: `Bearer ${member.token}`, 'content-type': 'application/json' }
    assert.equal((await fetch(`http://127.0.0.1:${address.port}/admin/sessions`, { headers: memberHeaders })).status, 403)
    for (const method of ['GET', 'POST']) {
      assert.equal((await fetch(url, { method, headers: memberHeaders, ...(method === 'POST' ? { body: JSON.stringify({ isSuperadmin: true }) } : {}) })).status, 403)
    }
    const headers = { authorization: `Bearer ${admin.token}`, 'content-type': 'application/json' }
    const options = await fetch(url + '/options', { headers })
    assert.equal(options.status, 200)
    assert.equal(options.headers.get('cache-control'), 'no-store')
    assert.equal((await fetch(url, { headers })).status, 503, 'no fake success without persistence')
    assert.equal((await fetch(url, { method: 'POST', headers, body: JSON.stringify({ ...base, coverageKind: 'region', coverageCode: '0300000000' }) })).status, 503)
  } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())) }
})
