import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import { runDatabaseTransaction } from '../db'
import { storedSessionToken } from './sessionTokens'

export class SessionIssuanceError extends Error {}

// Password checking is deliberately outside the transaction. Recheck the
// current authorization under locks before inserting, so access revocation
// cannot race a slow password check and leave a reusable session behind.
export async function issueDatabaseSession(userId: string, verifiedPasswordHash: string,
  loadProfile: (client: PoolClient) => Promise<Record<string, any> | undefined>) {
  return runDatabaseTransaction(async (client: PoolClient) => {
    const locked = await client.query('SELECT id, password_hash, status FROM users WHERE id=$1 FOR UPDATE', [userId])
    const user = locked.rows[0]
    if (!user || user.status !== 'active' || user.password_hash !== verifiedPasswordHash) throw new SessionIssuanceError('Invalid credentials.')
    const profile = await loadProfile(client)
    if (!profile || profile.id !== userId) throw new SessionIssuanceError('Invalid credentials.')
    const token = `mobile-${randomUUID()}`
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString()
    await client.query(`DELETE FROM sessions WHERE user_id=$1 AND (expires_at<=now() OR token IN
      (SELECT token FROM sessions WHERE user_id=$1 ORDER BY expires_at DESC, token LIMIT ALL OFFSET 19))`, [userId])
    await client.query('INSERT INTO sessions (token, user_id, expires_at) VALUES ($1,$2,$3)', [storedSessionToken(token), userId, expiresAt])
    return { token, expiresAt, profile }
  })
}
