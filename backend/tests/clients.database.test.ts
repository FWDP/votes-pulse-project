import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Pool } from 'pg'
import bcrypt from 'bcryptjs'
import express from 'express'

const databaseUrl = process.env.CLIENTS_TEST_DATABASE_URL

test('onboards all coverage types, authenticates client workspaces, and rolls back duplicate accounts', {
  skip: !databaseUrl && 'Set CLIENTS_TEST_DATABASE_URL to run in an isolated temporary schema.',
}, async () => {
  const adminPool = new Pool({ connectionString: databaseUrl })
  const schema = `clients_test_${randomUUID().replaceAll('-', '')}`
  const scopedUrl = new URL(databaseUrl!)
  scopedUrl.searchParams.set('options', `-c search_path=${schema}`)
  let closeDatabase: (() => Promise<void>) | undefined
  let server: ReturnType<ReturnType<typeof express>['listen']> | undefined
  try {
    await adminPool.query(`CREATE SCHEMA ${schema}`)
    process.env.DATABASE_URL = scopedUrl.toString()
    process.env.NODE_ENV = 'production'
    const db = await import('../src/db')
    closeDatabase = db.close
    for (const file of ['001_init.sql', '002_add_password.sql', '013_web_auth.sql', '014_client_onboarding.sql', '015_client_multi_coverage.sql', '016_client_invitations.sql', '017_session_token_storage.sql']) {
      if (file === '015_client_multi_coverage.sql') {
        await db.query(`INSERT INTO users (id,username,email,status,coverage_scope,coverage_code,coverage_value,home_location)
          VALUES ('legacy-user','legacy-user','legacy@example.test','active','locality','1380900000','Navotas','Navotas')`)
      }
      if (file === '017_session_token_storage.sql') {
        await db.query("INSERT INTO tenants (id,slug,name,status) VALUES ('legacy-tenant','legacy','Legacy','active')")
        await db.query("INSERT INTO workspaces (id,tenant_id,slug,name,product) VALUES ('legacy-workspace','legacy-tenant','legacy','Legacy','votes')")
        await db.query("INSERT INTO memberships (id,tenant_id,user_id,role,status,workspace_ids) VALUES ('legacy-membership','legacy-tenant','legacy-user','viewer','active','[\"legacy-workspace\"]')")
        await db.query("INSERT INTO sessions (token,user_id,expires_at) VALUES ('mobile-legacy-session-fixture','legacy-user',now()+interval '1 day')")
      }
      await db.query(await readFile(new URL(`../db/migrations/${file}`, import.meta.url), 'utf8'))
    }
    const legacy = await db.query("SELECT coverage_assignments FROM users WHERE id='legacy-user'")
    assert.deepEqual(legacy.rows[0].coverage_assignments, [{ id: '1380900000', label: 'Navotas', regionCode: '1300000000' }])
    const password = 'test-only-client-password'
    await db.query("INSERT INTO tenants (id,slug,name,status) VALUES ('admin-tenant','admin','Platform','active')")
    await db.query("INSERT INTO users (id,username,email,display_name,status,password_hash) VALUES ('admin-user','platform-admin','platform@example.test','Platform Admin','active',$1)", [await bcrypt.hash(password, 4)])
    await db.query("INSERT INTO memberships (id,tenant_id,user_id,role,status,workspace_ids) VALUES ('admin-membership','admin-tenant','admin-user','superadmin','active','[]')")

    const { createWebSession, getWebSession } = await import('../src/services/webSessions.service')
    assert.equal((await getWebSession('mobile-legacy-session-fixture'))?.user.id, 'legacy-user')
    const legacyCredential = await db.query("SELECT token FROM sessions WHERE user_id='legacy-user'")
    assert.match(legacyCredential.rows[0].token, /^[a-f0-9]{64}$/)
    assert.notEqual(legacyCredential.rows[0].token, 'mobile-legacy-session-fixture')
    assert.equal(await getWebSession(legacyCredential.rows[0].token), null)
    const { getClientCoverageOptions } = await import('../src/services/clients.service')
    const { default: router } = await import('../src/routes/clients')
    const { default: adminRouter } = await import('../src/routes/admin')
    const { default: reportsRouter } = await import('../src/routes/reports')
    const { requireSession } = await import('../src/middleware/auth')
    const { createMobileSession } = await import('../src/services/mobileSessions.service')
    const app = express(); app.use(express.json()); app.use('/clients', router)
    app.use('/admin', adminRouter); app.use('/reports', reportsRouter)
    app.get('/probe', requireSession, (request, response) => response.json((request as import('../src/middleware/auth').AuthRequest).auth?.user))
    server = app.listen(0, '127.0.0.1')
    await new Promise<void>(resolve => server!.once('listening', resolve))
    const address = server.address()
    assert.ok(address && typeof address !== 'string')
    const url = `http://127.0.0.1:${address.port}/clients`
    const admin = await createWebSession('platform-admin', password)
    const headers = { authorization: `Bearer ${admin.token}`, 'content-type': 'application/json' }
    const party = getClientCoverageOptions().partyLists[0]
    const inputs = [
      { coverageKind: 'region', coverageCodes: ['0300000000', '1300000000'] },
      { coverageKind: 'locality', coverageCodes: ['1381300000', '0301411000'] },
      { coverageKind: 'party-list', partyListIds: getClientCoverageOptions().partyLists.slice(0, 2).map(item => item.id), electionYear: party.electionYear },
    ]
    const tenantIds = new Set<string>()
    const createdClients: { id: string; userId: string; username: string; tenantId: string; workspaceId: string; coverageAssignments: { id: string }[] }[] = []
    const issuedTokens: string[] = []
    for (const [index, coverage] of inputs.entries()) {
      const input = { clientName: `Client ${index}`, displayName: `Admin ${index}`, email: `client${index}@example.test`, username: `client${index}`, password, ...coverage, isSuperadmin: true }
      const response = await fetch(url, { method: 'POST', headers, body: JSON.stringify(input) })
      assert.equal(response.status, 201)
      const client = await response.json()
      createdClients.push(client)
      assert.equal(client.username, input.username)
      assert.equal(client.coverageAssignments.length, 2)
      assert.equal('password' in client, false)
      assert.equal('passwordHash' in client, false)
      tenantIds.add(client.tenantId)
      const session = await createWebSession(input.username.toUpperCase(), password)
      issuedTokens.push(session.token)
      assert.equal(session.user.isSuperadmin, false)
      assert.equal(session.user.coverageScope, coverage.coverageKind)
      assert.deepEqual(session.user.coverageAssignments, client.coverageAssignments)
      assert.equal(session.tenant?.id, client.tenantId)
      assert.equal(session.workspace?.id, client.workspaceId)
      assert.deepEqual(await getWebSession(session.token), session)
      const clientHeaders = { authorization: `Bearer ${session.token}` }
      const probeUrl: string = `http://127.0.0.1:${address.port}/probe`
      const profile: { tenantId: string; workspaceId: string } = await (await fetch(probeUrl, { headers: clientHeaders })).json()
      assert.equal(profile.tenantId, client.tenantId); assert.equal(profile.workspaceId, client.workspaceId)
      process.env.MOBILE_AUTH_PROTOTYPE_ONLY = 'true'
      process.env.MOBILE_PROTOTYPE_PASSWORD = 'unused-test-prototype-password'
      await assert.rejects(createMobileSession(input.email, 'unused-test-prototype-password'))
      const mobile = await createMobileSession(input.email, password)
      assert.equal(mobile.user.id, client.userId); assert.equal(mobile.user.tenantId, client.tenantId)
      assert.equal(mobile.user.workspaceId, client.workspaceId)
      if (index === 0) {
        await db.query("UPDATE memberships SET status='inactive' WHERE user_id=$1", [client.userId])
        assert.equal((await fetch(probeUrl, { headers: clientHeaders })).status, 401)
        await db.query("UPDATE memberships SET status='active' WHERE user_id=$1", [client.userId])
        await db.query("UPDATE tenants SET status='inactive' WHERE id=$1", [client.tenantId])
        assert.equal((await fetch(probeUrl, { headers: clientHeaders })).status, 401)
        await db.query("UPDATE tenants SET status='active' WHERE id=$1", [client.tenantId])
        await db.query("UPDATE memberships SET workspace_ids='[]'::jsonb WHERE user_id=$1", [client.userId])
        assert.equal((await fetch(`http://127.0.0.1:${address.port}/reports`, { headers: clientHeaders })).status, 403)
        await db.query('UPDATE memberships SET workspace_ids=$1::jsonb WHERE user_id=$2', [JSON.stringify([client.workspaceId]), client.userId])
      }
      assert.equal((await fetch(url, { headers: { authorization: `Bearer ${session.token}` } })).status, 403)
      if (coverage.coverageKind === 'party-list') assert.equal(session.user.partyListId, party.id)
      const { rows } = await db.query('SELECT password_hash FROM users WHERE id=$1', [client.userId])
      assert.notEqual(rows[0].password_hash, password)
      assert.ok(await bcrypt.compare(password, rows[0].password_hash))
    }
    assert.equal(tenantIds.size, 3, 'each client receives its own tenant')
    const before = await db.query('SELECT count(*) FROM tenants')
    for (const duplicate of [
      { username: 'CLIENT0', email: 'unique@example.test' },
      { username: 'unique-user', email: 'CLIENT0@EXAMPLE.TEST' },
    ]) {
      const response = await fetch(url, { method: 'POST', headers, body: JSON.stringify({
        clientName: 'Duplicate', displayName: 'Duplicate', password, ...inputs[0], ...duplicate,
      }) })
      assert.equal(response.status, 409)
      assert.equal((await db.query('SELECT count(*) FROM tenants')).rows[0].count, before.rows[0].count)
    }
    const list = await fetch(url, { headers })
    assert.equal(list.status, 200)
    assert.equal((await list.json()).data.length, 3)
    const listedSessions = await fetch(`http://127.0.0.1:${address.port}/admin/sessions`, { headers })
    assert.equal(listedSessions.status, 200)
    const sessions = await listedSessions.json()
    assert.ok(sessions.length > 0)
    assert.ok(sessions.every((session: { id?: string; token?: string }) => session.id && !session.token))
    assert.ok(!JSON.stringify(sessions).includes(admin.token))
    const target = createdClients[0]
    const patch = (id: string, section: string, body: unknown, bearer = admin.token) => fetch(`${url}/${id}/${section}`, {
      method: 'PATCH', headers: { ...headers, authorization: `Bearer ${bearer}` }, body: JSON.stringify(body),
    })
    const selections = [
      { coverageKind: 'locality', coverageCodes: ['1830200000', '1381300000'] },
      { coverageKind: 'party-list', partyListIds: getClientCoverageOptions().partyLists.slice(0, 2).map(item => item.id), electionYear: 2025 },
      { coverageKind: 'region', coverageCodes: ['1800000000', '0700000000'] },
    ]
    assert.equal((await patch(target.id, 'coverage', selections[0], issuedTokens[1])).status, 403)
    assert.equal((await patch(target.id, 'status', { status: 'inactive' }, issuedTokens[1])).status, 403)
    assert.equal((await patch('unknown-client', 'coverage', selections[0])).status, 404)
    assert.equal((await patch('unknown-client', 'status', { status: 'inactive' })).status, 404)
    assert.equal((await patch(target.id, 'coverage', { coverageKind: 'region', coverageCodes: ['1381300000'] })).status, 400)
    assert.equal((await patch(target.id, 'status', { status: 'deleted' })).status, 400)
    assert.ok(await getWebSession(issuedTokens[0]), 'failed edits do not revoke valid sessions')
    const beforeEdit = await db.query('SELECT username,email,password_hash FROM users WHERE id=$1', [target.userId])
    let previousToken = issuedTokens[0]
    for (const selection of selections) {
      const edited = await patch(target.id, 'coverage', { ...selection, isSuperadmin: true, role: 'superadmin', username: 'forged', password: 'forged' })
      assert.equal(edited.status, 200)
      const updated = await edited.json()
      assert.equal(updated.id, target.id); assert.equal(updated.tenantId, target.tenantId); assert.equal(updated.workspaceId, target.workspaceId)
      assert.equal(updated.coverageKind, selection.coverageKind); assert.equal(updated.coverageAssignments.length, 2)
      assert.equal(await getWebSession(previousToken), null)
      const next = await createWebSession(target.username, password)
      assert.equal(next.user.coverageScope, selection.coverageKind)
      assert.deepEqual(next.user.coverageAssignments, updated.coverageAssignments)
      assert.equal(next.user.isSuperadmin, false)
      if (selection.coverageKind === 'party-list') {
        assert.equal(next.user.regionCode, undefined); assert.equal(next.user.coverageCode, undefined)
        assert.equal(next.user.partyListId, selection.partyListIds![0])
      } else {
        assert.equal(next.user.partyListId, undefined); assert.equal(next.user.electionYear, undefined)
      }
      previousToken = next.token
    }
    assert.deepEqual((await db.query('SELECT username,email,password_hash FROM users WHERE id=$1', [target.userId])).rows, beforeEdit.rows)
    assert.ok(await getWebSession(issuedTokens[1]), 'other clients retain access')
    const mobile = await createMobileSession('client0@example.test', password)
    assert.equal((await patch(target.id, 'status', { status: 'inactive' })).status, 200)
    assert.equal(await getWebSession(previousToken), null)
    assert.equal((await fetch(`http://127.0.0.1:${address.port}/probe`, { headers: { authorization: `Bearer ${mobile.token}` } })).status, 401)
    await assert.rejects(createWebSession(target.username, password))
    await assert.rejects(createMobileSession('client0@example.test', password))
    const inactive = (await (await fetch(url, { headers })).json()).data.find((client: { id: string }) => client.id === target.id)
    assert.equal(inactive.accountStatus, 'inactive')
    assert.ok(await getWebSession(issuedTokens[1]))
    const reactivated = await patch(target.id, 'status', { status: 'active' })
    assert.equal(reactivated.status, 200); assert.equal((await reactivated.json()).accountStatus, 'active')
    assert.equal(await getWebSession(previousToken), null, 'reactivation does not resurrect revoked sessions')
    const restored = await createWebSession(target.username, password)
    assert.equal(restored.user.coverageScope, 'region')
    assert.deepEqual(restored.user.coverageAssignments?.map(area => area.id), ['1800000000', '0700000000'])
    await assert.rejects(createWebSession('client0', 'incorrect-password'))

    // Pause after a password check, revoke access, then allow login to continue.
    // Session insertion must recheck authorization rather than trust its old row.
    const originalCompare = bcrypt.compare
    let passwordChecked!: () => void
    let continueLogin!: () => void
    const checked = new Promise<void>(resolve => { passwordChecked = resolve })
    const resume = new Promise<void>(resolve => { continueLogin = resolve })
    const targetHash = beforeEdit.rows[0].password_hash
    bcrypt.compare = (async (value: string, hash: string) => {
      const accepted = await originalCompare(value, hash)
      if (hash === targetHash && accepted) { passwordChecked(); await resume }
      return accepted
    }) as typeof bcrypt.compare
    try {
      const inFlight = createWebSession(target.username, password)
      const denied = assert.rejects(inFlight)
      await checked
      assert.equal((await patch(target.id, 'status', { status: 'inactive' })).status, 200)
      continueLogin()
      await denied
      assert.equal((await db.query('SELECT count(*)::int AS count FROM sessions WHERE user_id=$1', [target.userId])).rows[0].count, 0)
    } finally { continueLogin(); bcrypt.compare = originalCompare }
    assert.equal((await patch(target.id, 'status', { status: 'active' })).status, 200)
    const maximumPassword = 'p'.repeat(72)
    await db.query('UPDATE users SET password_hash=$1 WHERE id=$2', [await bcrypt.hash(maximumPassword, 4), target.userId])
    assert.ok(await createWebSession(target.username, maximumPassword))
    await assert.rejects(createWebSession(target.username, maximumPassword + 'extra'))
    await assert.rejects(createMobileSession('client0@example.test', maximumPassword + 'extra'))
  } finally {
    if (server) await new Promise<void>((resolve, reject) => server!.close(error => error ? reject(error) : resolve()))
    if (closeDatabase) await closeDatabase()
    await adminPool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`)
    await adminPool.end()
  }
})
