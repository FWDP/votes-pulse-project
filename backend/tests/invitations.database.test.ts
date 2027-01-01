import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Pool } from 'pg'
import bcrypt from 'bcryptjs'
import express from 'express'
import { startFakeSmtp, invitationTokenFromEmail } from './helpers/fakeSmtp'

const databaseUrl = process.env.CLIENTS_TEST_DATABASE_URL

test('SMTP invitations activate once, preserve coverage, expire, resend, and report failures honestly', {
  skip: !databaseUrl && 'Set CLIENTS_TEST_DATABASE_URL to run in a temporary schema with a local SMTP test server.',
}, async () => {
  const smtp = await startFakeSmtp()
  process.env.SMTP_HOST = '127.0.0.1'; process.env.SMTP_PORT = String(smtp.port)
  process.env.SMTP_SECURE = 'false'; process.env.SMTP_REQUIRE_TLS = 'false'
  delete process.env.SMTP_USER; delete process.env.SMTP_PASSWORD
  process.env.EMAIL_FROM = 'invitations@example.test'; process.env.PUBLIC_APP_URL = 'https://votes.example.test'
  const pool = new Pool({ connectionString: databaseUrl })
  const schema = `invitations_test_${randomUUID().replaceAll('-', '')}`
  const url = new URL(databaseUrl!); url.searchParams.set('options', `-c search_path=${schema}`)
  let closeDatabase: (() => Promise<void>) | undefined
  let server: ReturnType<ReturnType<typeof express>['listen']> | undefined
  try {
    await pool.query(`CREATE SCHEMA ${schema}`)
    process.env.DATABASE_URL = url.toString(); process.env.NODE_ENV = 'production'
    const db = await import('../src/db'); closeDatabase = db.close
    for (const name of ['001_init.sql', '002_add_password.sql', '013_web_auth.sql', '014_client_onboarding.sql', '015_client_multi_coverage.sql', '016_client_invitations.sql', '017_session_token_storage.sql']) {
      await db.query(await readFile(new URL(`../db/migrations/${name}`, import.meta.url), 'utf8'))
    }
    const adminPassword = 'test-only-admin-password'
    await db.query("INSERT INTO tenants (id,slug,name,status) VALUES ('platform','platform','Platform','active')")
    await db.query("INSERT INTO users (id,username,email,status,password_hash) VALUES ('admin','platform-admin','admin@example.test','active',$1)", [await bcrypt.hash(adminPassword, 4)])
    await db.query("INSERT INTO memberships (id,tenant_id,user_id,role,status,workspace_ids) VALUES ('admin','platform','admin','superadmin','active','[]')")
    const { createWebSession } = await import('../src/services/webSessions.service')
    const { default: clientsRouter } = await import('../src/routes/clients')
    const { default: invitationRouter } = await import('../src/routes/invitations')
    const app = express(); app.use(express.json()); app.use('/clients', clientsRouter); app.use('/invitations', invitationRouter)
    server = app.listen(0, '127.0.0.1'); await new Promise<void>(resolve => server!.once('listening', resolve))
    const address = server.address(); assert.ok(address && typeof address !== 'string')
    const base = `http://127.0.0.1:${address.port}`
    const admin = await createWebSession('platform-admin', adminPassword)
    const headers = { authorization: `Bearer ${admin.token}`, 'content-type': 'application/json' }
    const post = (path: string, body: unknown, authorized = false) => fetch(base + path, {
      method: 'POST', headers: authorized ? headers : { 'content-type': 'application/json' }, body: JSON.stringify(body),
    })
    const create = (suffix: string) => post('/clients', { clientName: `Invitation ${suffix}`, displayName: 'Client Admin', username: `invite-${suffix}`,
      email: `${suffix}@example.test`, coverageKind: 'locality', coverageCodes: ['1381300000', '0301411000'], sendInvitation: true }, true)

    const response = await create('one'); assert.equal(response.status, 201)
    const client = await response.json()
    assert.equal(client.accountStatus, 'invited'); assert.equal(client.invitation.status, 'sent')
    assert.equal(smtp.messages.length, 1)
    const token = invitationTokenFromEmail(smtp.messages[0])
    assert.ok(!JSON.stringify(client).includes(token))
    const stored = await db.query('SELECT token_hash FROM client_invitations WHERE client_id=$1', [client.id])
    assert.notEqual(stored.rows[0].token_hash, token); assert.match(stored.rows[0].token_hash, /^[a-f0-9]{64}$/)
    await assert.rejects(createWebSession(client.username, 'anything-at-all'))
    const inspect = await post('/invitations/inspect', { token }); assert.equal(inspect.status, 200)
    assert.equal((await inspect.json()).username, client.username)
    assert.equal((await post('/invitations/accept', { token, password: 'short' })).status, 400)
    const password = 'client-chosen-password'
    const accepted = await Promise.all([post('/invitations/accept', { token, password }), post('/invitations/accept', { token, password })])
    assert.deepEqual(accepted.map(result => result.status).sort(), [200, 410])
    const session = await createWebSession(client.username, password)
    assert.equal(session.user.isSuperadmin, false)
    assert.deepEqual(session.user.coverageAssignments, client.coverageAssignments)
    assert.equal((await post('/invitations/inspect', { token })).status, 410)
    assert.equal((await post(`/clients/${client.id}/invitation`, {}, true)).status, 409)
    assert.equal((await post(`/clients/${client.id}/invitation`, {})).status, 401)

    const second = await (await create('two')).json()
    const expiredToken = invitationTokenFromEmail(smtp.messages.at(-1)!)
    assert.equal((await post(`/clients/${second.id}/invitation`, {}, true)).status, 429)
    await db.query("UPDATE client_invitations SET created_at=now()-interval '4 days', expires_at=now()-interval '1 second' WHERE client_id=$1", [second.id])
    assert.equal((await post('/invitations/inspect', { token: expiredToken })).status, 410)
    const resent = await post(`/clients/${second.id}/invitation`, {}, true)
    assert.equal(resent.status, 200); assert.equal((await resent.json()).status, 'sent')
    const newToken = invitationTokenFromEmail(smtp.messages.at(-1)!)
    assert.notEqual(newToken, expiredToken)
    assert.equal((await post('/invitations/inspect', { token: expiredToken })).status, 410)
    assert.equal((await post('/invitations/inspect', { token: newToken })).status, 200)

    const pending = await (await create('deactivation')).json()
    const revokedToken = invitationTokenFromEmail(smtp.messages.at(-1)!)
    const changeStatus = (status: string) => fetch(`${base}/clients/${pending.id}/status`, { method: 'PATCH', headers, body: JSON.stringify({ status }) })
    assert.equal((await changeStatus('inactive')).status, 200)
    assert.equal((await post('/invitations/inspect', { token: revokedToken })).status, 410)
    assert.equal((await post('/invitations/accept', { token: revokedToken, password: 'never-activate-disabled' })).status, 410)
    const enabled = await changeStatus('active')
    assert.equal(enabled.status, 200)
    const pendingAgain = await enabled.json()
    assert.equal(pendingAgain.accountStatus, 'invited'); assert.equal(pendingAgain.invitation.status, 'revoked')
    await assert.rejects(createWebSession(pending.username, 'anything'))
    assert.equal((await post('/invitations/inspect', { token: revokedToken })).status, 410)
    await db.query("UPDATE client_invitations SET created_at=now()-interval '2 minutes' WHERE client_id=$1", [pending.id])
    assert.equal((await post(`/clients/${pending.id}/invitation`, {}, true)).status, 200)
    const replacementToken = invitationTokenFromEmail(smtp.messages.at(-1)!)
    assert.notEqual(replacementToken, revokedToken)
    assert.equal((await post('/invitations/inspect', { token: replacementToken })).status, 200)

    smtp.state.rejectDelivery = true
    const failed = await create('failed'); assert.equal(failed.status, 201)
    const failedClient = await failed.json(); assert.equal(failedClient.invitation.status, 'failed')
    assert.equal(failedClient.accountStatus, 'invited')
    const list = await (await fetch(base + '/clients', { headers })).json()
    assert.equal(list.data.find((value: { id: string }) => value.id === failedClient.id).invitation.status, 'failed')
    assert.equal(list.data.find((value: { id: string }) => value.id === client.id).accountStatus, 'active')
    const before = await db.query('SELECT count(*) FROM clients')
    delete process.env.SMTP_HOST
    assert.equal((await create('unconfigured')).status, 503)
    assert.equal((await db.query('SELECT count(*) FROM clients')).rows[0].count, before.rows[0].count)
    const manual = await post('/clients', { clientName: 'Manual', displayName: 'Manual Admin', username: 'manual-admin', email: 'manual@example.test',
      password: 'manual-test-password', coverageKind: 'region', coverageCodes: ['0300000000'] }, true)
    assert.equal(manual.status, 201); assert.equal((await manual.json()).accountStatus, 'active')
  } finally {
    if (server) await new Promise<void>((resolve, reject) => server!.close(error => error ? reject(error) : resolve()))
    if (closeDatabase) await closeDatabase()
    await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); await pool.end(); await smtp.close()
  }
})
