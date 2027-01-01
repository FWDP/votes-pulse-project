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
    for (const file of ['001_init.sql', '002_add_password.sql', '013_web_auth.sql', '014_client_onboarding.sql', '015_client_multi_coverage.sql', '016_client_invitations.sql']) {
      if (file === '015_client_multi_coverage.sql') {
        await db.query(`INSERT INTO users (id,username,email,status,coverage_scope,coverage_code,coverage_value,home_location)
          VALUES ('legacy-user','legacy-user','legacy@example.test','active','locality','1380900000','Navotas','Navotas')`)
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
    const { getClientCoverageOptions } = await import('../src/services/clients.service')
    const { default: router } = await import('../src/routes/clients')
    const app = express(); app.use(express.json()); app.use('/clients', router)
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
    for (const [index, coverage] of inputs.entries()) {
      const input = { clientName: `Client ${index}`, displayName: `Admin ${index}`, email: `client${index}@example.test`, username: `client${index}`, password, ...coverage, isSuperadmin: true }
      const response = await fetch(url, { method: 'POST', headers, body: JSON.stringify(input) })
      assert.equal(response.status, 201)
      const client = await response.json()
      assert.equal(client.username, input.username)
      assert.equal(client.coverageAssignments.length, 2)
      assert.equal('password' in client, false)
      assert.equal('passwordHash' in client, false)
      tenantIds.add(client.tenantId)
      const session = await createWebSession(input.username.toUpperCase(), password)
      assert.equal(session.user.isSuperadmin, false)
      assert.equal(session.user.coverageScope, coverage.coverageKind)
      assert.deepEqual(session.user.coverageAssignments, client.coverageAssignments)
      assert.equal(session.tenant?.id, client.tenantId)
      assert.equal(session.workspace?.id, client.workspaceId)
      assert.deepEqual(await getWebSession(session.token), session)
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
    await assert.rejects(createWebSession('client0', 'incorrect-password'))
  } finally {
    if (server) await new Promise<void>((resolve, reject) => server!.close(error => error ? reject(error) : resolve()))
    if (closeDatabase) await closeDatabase()
    await adminPool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`)
    await adminPool.end()
  }
})
