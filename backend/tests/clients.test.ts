import assert from 'node:assert/strict'
import test from 'node:test'
import express from 'express'

process.env.DATABASE_URL = ''
process.env.NODE_ENV = 'test'
process.env.WEB_DEV_PASSWORD = 'test-client-admin-password'
const { getClientCoverageOptions, validateClientOnboarding, validateClientCoverage } = await import('../src/services/clients.service')
const { createWebSession } = await import('../src/services/webSessions.service')
const { default: router } = await import('../src/routes/clients')
const { default: adminRouter } = await import('../src/routes/admin')
const { default: dashboardRouter } = await import('../src/routes/dashboard')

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
    { coverageKind: 'region', coverageCodes: [] },
    { coverageKind: 'region', coverageCodes: ['0300000000', '1381300000'] },
    { coverageKind: 'region', coverageCodes: ['0300000000'], coverageCode: '1300000000' },
    { coverageKind: 'locality', coverageCodes: '1381300000' },
    { coverageKind: 'party-list', partyListIds: [], electionYear: 2025 },
    { coverageKind: 'party-list', partyListIds: ['unknown'], electionYear: 2025 },
  ]) assert.throws(() => validateClientOnboarding({ ...base, ...extra }))
})

test('validates and deduplicates multiple assignments across regions and party-list organizations', () => {
  const region = validateClientOnboarding({ ...base, coverageKind: 'region', coverageCodes: ['0300000000', '1300000000', '0300000000'] })
  assert.equal(region.coverageAssignments.length, 2)
  const locality = validateClientOnboarding({ ...base, coverageKind: 'locality', coverageCodes: ['1381300000', '0301411000'] })
  assert.deepEqual(locality.coverageAssignments.map(area => area.regionCode), ['1300000000', '0300000000'])
  assert.equal(locality.coverageAssignments[1].provinceCode, '0301400000')
  const partyListIds = getClientCoverageOptions().partyLists.slice(0, 2).map(item => item.id)
  const party = validateClientOnboarding({ ...base, coverageKind: 'party-list', partyListIds, electionYear: 2025 })
  assert.deepEqual(party.coverageAssignments.map(area => area.id), partyListIds)
})

test('coverage edits validate selections independently of identity and never accept privilege fields', () => {
  const coverage = validateClientCoverage({ coverageKind: 'region', coverageCodes: ['1800000000', '0600000000', '1800000000'], isSuperadmin: true, username: 'forged' })
  assert.equal(coverage.coverageAssignments.length, 2)
  assert.equal('isSuperadmin' in coverage, false)
  assert.equal('username' in coverage, false)
  for (const value of [null, [], {}, { coverageKind: 'region', coverageCodes: [] }, { coverageKind: 'region', coverageCodes: ['1381300000'] }, { coverageKind: 'party-list', electionYear: 2025, partyListIds: ['unknown'] }]) {
    assert.throws(() => validateClientCoverage(value))
  }
})

test('onboarding API requires a real superadmin browser session even in development', async () => {
  const app = express(); app.use(express.json()); app.use('/clients', router); app.use('/admin', adminRouter); app.use('/dashboard', dashboardRouter)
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
    for (const path of ['/test-client/status', '/test-client/coverage']) {
      assert.equal((await fetch(url + path, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 401)
      assert.equal((await fetch(url + path, { method: 'PATCH', headers: memberHeaders, body: '{}' })).status, 403)
    }
    assert.equal((await fetch(`http://127.0.0.1:${address.port}/admin/sessions`, { headers: memberHeaders })).status, 403)
    for (const method of ['GET', 'POST']) {
      assert.equal((await fetch(url, { method, headers: memberHeaders, ...(method === 'POST' ? { body: JSON.stringify({ isSuperadmin: true }) } : {}) })).status, 403)
    }
    const headers = { authorization: `Bearer ${admin.token}`, 'content-type': 'application/json' }
    const dashboard = `http://127.0.0.1:${address.port}/dashboard?start=2027-01-01&end=2027-01-31&`
    const combined = await fetch(dashboard + 'coverageKind=locality&coverageCodes=1381300000,0301411000', { headers })
    assert.equal(combined.status, 200)
    const metrics = await combined.json()
    assert.equal(metrics.simulation, true)
    assert.deepEqual(metrics.areas.map((area: { id: string }) => area.id), ['1381300000', '0301411000'])
    const partyIds = getClientCoverageOptions().partyLists.slice(0, 2).map(party => party.id)
    const parties = await fetch(dashboard + 'partyListIds=' + partyIds.join(','), { headers })
    assert.equal(parties.status, 200)
    assert.equal((await parties.json()).areas.length, 2)
    for (const query of [
      'coverageKind=region&coverageCodes=1381300000',
      'coverageKind=locality&coverageCodes=unknown',
      'partyListIds=unknown',
      'coverageKind=region&coverageCodes=1300000000&area=national',
    ]) assert.equal((await fetch(dashboard + query, { headers })).status, 400)
    const options = await fetch(url + '/options', { headers })
    assert.equal(options.status, 200)
    assert.equal(options.headers.get('cache-control'), 'no-store')
    assert.equal((await fetch(url, { headers })).status, 503, 'no fake success without persistence')
    assert.equal((await fetch(url, { method: 'POST', headers, body: JSON.stringify({ ...base, coverageKind: 'region', coverageCode: '0300000000' }) })).status, 503)
    assert.equal((await fetch(url + '/client/status', { method: 'PATCH', headers, body: JSON.stringify({ status: 'inactive' }) })).status, 503)
    assert.equal((await fetch(url + '/client/coverage', { method: 'PATCH', headers, body: JSON.stringify({ coverageKind: 'region', coverageCodes: ['1800000000'] }) })).status, 503)
  } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())) }
})
