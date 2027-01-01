import { createHash, randomBytes, randomUUID } from 'node:crypto'
import bcrypt from 'bcryptjs'
import { dbEnabled, query, runDatabaseTransaction } from '../db'
import { emailInvitationsAvailable, invitationUrl, sendInvitationEmail } from './invitationEmail.service'
import type { InvitationDelivery, InvitationDetails } from '../../../shared/clients'

export class InvitationError extends Error {
  constructor(message: string, readonly status = 400) { super(message) }
}

const invalidInvitation = () => new InvitationError('This invitation is invalid or has expired. Ask your administrator for a new invitation.', 410)
const tokenDigest = (token: string) => createHash('sha256').update(token).digest('hex')
const validToken = (token: unknown): token is string => typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token)

export async function prepareInvitation(client: { query: (sql: string, values?: any[]) => Promise<any> }, clientId: string, userId: string, createdBy: string) {
  const token = randomBytes(32).toString('base64url')
  const id = randomUUID()
  const expiresAt = new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString()
  await client.query(`INSERT INTO client_invitations (id, client_id, user_id, token_hash, created_by, expires_at)
    VALUES ($1,$2,$3,$4,$5,$6)`, [id, clientId, userId, tokenDigest(token), createdBy, expiresAt])
  return { id, token, expiresAt }
}

export async function deliverInvitation(invitation: Awaited<ReturnType<typeof prepareInvitation>>, details: {
  clientName: string; displayName: string; email: string; username: string; coverageLabel: string
}): Promise<InvitationDelivery> {
  try {
    await sendInvitationEmail(details.email, { ...details, url: invitationUrl(invitation.token), expiresAt: invitation.expiresAt })
  } catch {
    // Keep the pending account so an administrator can retry, without exposing
    // SMTP credentials, provider errors, email bodies or activation tokens.
    await query("UPDATE client_invitations SET delivery_status='failed' WHERE id=$1", [invitation.id]).catch(() => undefined)
    return { status: 'failed', expiresAt: invitation.expiresAt }
  }
  try { await query("UPDATE client_invitations SET delivery_status='sent', sent_at=now() WHERE id=$1", [invitation.id]) }
  catch { return { status: 'pending', expiresAt: invitation.expiresAt } }
  return { status: 'sent', expiresAt: invitation.expiresAt, sentAt: new Date().toISOString() }
}

export async function resendClientInvitation(clientId: string, createdBy: string): Promise<InvitationDelivery> {
  if (!dbEnabled || !emailInvitationsAvailable()) throw new InvitationError('Email invitations are not configured.', 503)
  const prepared = await runDatabaseTransaction(async client => {
    const { rows } = await client.query(`SELECT c.id, c.user_id, t.name AS client_name, u.display_name, u.email, u.username, u.coverage_value, u.status
      FROM clients c JOIN users u ON u.id=c.user_id JOIN tenants t ON t.id=c.tenant_id AND t.status='active'
      WHERE c.id=$1 FOR UPDATE OF c, u`, [clientId])
    const row = rows[0]
    if (!row) throw new InvitationError('Client not found.', 404)
    if (row.status !== 'invited') throw new InvitationError('This account is already active. An invitation cannot be resent.', 409)
    const recent = await client.query("SELECT 1 FROM client_invitations WHERE client_id=$1 AND created_at>now()-interval '60 seconds' LIMIT 1", [clientId])
    if (recent.rows.length) throw new InvitationError('Wait one minute before resending this invitation.', 429)
    await client.query('UPDATE client_invitations SET revoked_at=now() WHERE user_id=$1 AND accepted_at IS NULL AND revoked_at IS NULL', [row.user_id])
    return { invitation: await prepareInvitation(client, clientId, row.user_id, createdBy), details: {
      clientName: row.client_name, displayName: row.display_name, email: row.email, username: row.username, coverageLabel: row.coverage_value,
    } }
  })
  return deliverInvitation(prepared.invitation, prepared.details)
}

const invitationSelection = `SELECT i.*, t.name AS client_name, u.display_name, u.email, u.username, u.coverage_value
  FROM client_invitations i JOIN clients c ON c.id=i.client_id AND c.user_id=i.user_id
  JOIN users u ON u.id=i.user_id AND u.status='invited'
  JOIN tenants t ON t.id=c.tenant_id AND t.status='active'
  WHERE i.token_hash=$1 AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at>now()
    AND EXISTS (SELECT 1 FROM memberships m WHERE m.user_id=i.user_id AND m.tenant_id=c.tenant_id AND m.status='active')`

export async function inspectClientInvitation(token: unknown): Promise<InvitationDetails> {
  if (!validToken(token)) throw invalidInvitation()
  if (!dbEnabled) throw new InvitationError('Invitation service is unavailable.', 503)
  const { rows } = await query(invitationSelection, [tokenDigest(token)])
  const row = rows[0]
  if (!row) throw invalidInvitation()
  return { clientName: row.client_name, displayName: row.display_name, email: row.email,
    username: row.username, coverageLabel: row.coverage_value, expiresAt: new Date(row.expires_at).toISOString() }
}

export async function acceptClientInvitation(token: unknown, password: unknown): Promise<{ username: string }> {
  if (!validToken(token)) throw invalidInvitation()
  if (typeof password !== 'string' || password.length < 12 || Buffer.byteLength(password, 'utf8') > 72) {
    throw new InvitationError('Use at least 12 characters and at most 72 UTF-8 bytes for your password.')
  }
  await inspectClientInvitation(token)
  const passwordHash = await bcrypt.hash(password, 12)
  return runDatabaseTransaction(async client => {
    // Lock the user before the invitation, matching the resend lock order.
    const owner = await client.query('SELECT user_id FROM client_invitations WHERE token_hash=$1', [tokenDigest(token)])
    if (!owner.rows[0]) throw invalidInvitation()
    await client.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [owner.rows[0].user_id])
    const { rows } = await client.query(invitationSelection + ' FOR UPDATE OF i', [tokenDigest(token)])
    const row = rows[0]
    if (!row) throw invalidInvitation()
    await client.query("UPDATE users SET password_hash=$1, status='active' WHERE id=$2", [passwordHash, row.user_id])
    await client.query('UPDATE client_invitations SET accepted_at=now() WHERE id=$1', [row.id])
    await client.query('UPDATE client_invitations SET revoked_at=now() WHERE user_id=$1 AND id<>$2 AND accepted_at IS NULL AND revoked_at IS NULL', [row.user_id, row.id])
    await client.query('DELETE FROM sessions WHERE user_id=$1', [row.user_id])
    return { username: row.username }
  })
}
