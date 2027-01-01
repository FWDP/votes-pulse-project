import { timingSafeEqual } from 'node:crypto'
import bcrypt from 'bcryptjs'
import type { WebSession, WebUser } from '../../../shared/webAuth'
import { authMemberships } from '../config/auth.config'
import { developmentWebUsers } from '../config/webAuth.config'
import { dbEnabled, query } from '../db'
import { storedSessionToken } from './sessionTokens'
import { issueDatabaseSession, SessionIssuanceError } from './sessionIssuance.service'
import { createDevelopmentMobileSession, getPrototypeMobileSession, revokeMobileSession } from './mobileSessions.service'

// Track browser issuance separately: prototype mobile credentials must never
// mint a browser session, even for an allowlisted identity.
const developmentWebTokens = new Map<string, number>()

export class WebAuthenticationError extends Error {
  constructor(message = 'Invalid username or password.', readonly status = 401) { super(message) }
}

const databaseWebUser = (row: Record<string, any>): WebUser => ({
  id: row.id, email: row.email, username: row.username, displayName: row.display_name ?? row.username,
  licenseTier: row.license_tier ?? 'city-district-municipality',
  isSuperadmin: String(row.role).toLowerCase() === 'superadmin',
  role: String(row.role).toLowerCase(),
  ...(row.home_location != null && { homeLocation: row.home_location }),
  ...(row.coverage_scope != null && { coverageScope: row.coverage_scope }),
  ...(row.coverage_value != null && { coverageValue: row.coverage_value }),
  ...(row.coverage_code != null && { coverageCode: row.coverage_code }),
  ...(row.province_code != null && { provinceCode: row.province_code }),
  ...(row.region_code != null && { regionCode: row.region_code }),
  ...(row.party_list_id != null && { partyListId: row.party_list_id }),
  ...(row.election_year != null && { electionYear: row.election_year }),
  ...(Array.isArray(row.coverage_assignments) && { coverageAssignments: row.coverage_assignments }),
})

const sessionWorkspace = (row: Record<string, any>) => ({
  ...(row.tenant_id && row.tenant_slug && { tenant: {
    id: row.tenant_id, slug: row.tenant_slug, name: row.tenant_name,
  } }),
  ...(row.workspace_id && { workspace: {
    id: row.workspace_id, slug: row.workspace_slug, name: row.workspace_name, product: row.workspace_product,
  } }),
})

export const createWebSession = async (username: string, password: string): Promise<WebSession> => {
  if (Buffer.byteLength(password, 'utf8') > 72) throw new WebAuthenticationError()
  if (dbEnabled) {
    // Web authentication must never honor MOBILE_AUTH_PROTOTYPE_ONLY.
    const selection = `
      SELECT u.*, m.tenant_id, m.role, m.workspace_ids, t.slug AS tenant_slug, t.name AS tenant_name,
        w.id AS workspace_id, w.slug AS workspace_slug, w.name AS workspace_name, w.product AS workspace_product
      FROM users u
      JOIN memberships m ON m.user_id = u.id AND m.status = 'active'
      JOIN tenants t ON t.id = m.tenant_id AND t.status = 'active'
      LEFT JOIN workspaces w ON w.id = (m.workspace_ids->>0) AND w.tenant_id = m.tenant_id
      WHERE lower(u.username) = $1 AND u.status = 'active'
      ORDER BY m.tenant_id LIMIT 1
    `
    const values = [username.trim().toLowerCase()]
    const { rows } = await query(selection, values)
    const row = rows[0]
    if (!row?.password_hash || !await bcrypt.compare(password, row.password_hash)) throw new WebAuthenticationError()
    try {
      const issued = await issueDatabaseSession(row.id, row.password_hash, async client =>
        (await client.query(selection + ' FOR SHARE OF m, t', values)).rows[0])
      return { token: issued.token, expiresAt: issued.expiresAt, user: databaseWebUser(issued.profile), ...sessionWorkspace(issued.profile) }
    } catch (error) {
      if (error instanceof SessionIssuanceError) throw new WebAuthenticationError()
      throw error
    }
  }
  if (process.env.NODE_ENV === 'production') throw new WebAuthenticationError()
  const expected = process.env.WEB_DEV_PASSWORD
  if (!expected) throw new WebAuthenticationError('WEB_DEV_PASSWORD must be set for development web login without a database.', 503)
  const user = developmentWebUsers.find(candidate => candidate.username === username.trim().toLowerCase())
  const supplied = Buffer.from(password)
  const secret = Buffer.from(expected)
  if (!user || supplied.length !== secret.length || !timingSafeEqual(supplied, secret)) throw new WebAuthenticationError()
  const membership = authMemberships.find(m => m.userId === user.id && m.status === 'active')!
  const session = createDevelopmentMobileSession({
    id: user.id, email: user.email, displayName: user.displayName,
    role: user.isSuperadmin ? 'superadmin' : 'field-reporter',
    tenantId: membership.tenantId, workspaceId: membership.workspaceIds[0],
    coverageLabel: user.homeLocation ?? 'National coverage', coverageCode: user.coverageCode,
    provinceCode: user.provinceCode, regionCode: user.regionCode,
    coverageScope: user.coverageScope, coverageAssignments: user.coverageAssignments,
    partyListId: user.partyListId, electionYear: user.electionYear,
  })
  for (const [token, expiresAt] of developmentWebTokens) {
    if (expiresAt <= Date.now()) developmentWebTokens.delete(token)
  }
  developmentWebTokens.set(session.token, Date.parse(session.expiresAt))
  return { token: session.token, expiresAt: session.expiresAt, user }
}

export const getWebSession = async (token: string): Promise<WebSession | null> => {
  if (dbEnabled) {
    if (!token.startsWith('mobile-')) return null
    const { rows } = await query(`
      SELECT u.*, s.expires_at, m.role, m.tenant_id, t.slug AS tenant_slug, t.name AS tenant_name,
        w.id AS workspace_id, w.slug AS workspace_slug, w.name AS workspace_name, w.product AS workspace_product
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      JOIN memberships m ON m.user_id = u.id AND m.status = 'active'
      JOIN tenants t ON t.id = m.tenant_id AND t.status = 'active'
      LEFT JOIN workspaces w ON w.id = (m.workspace_ids->>0) AND w.tenant_id = m.tenant_id
      WHERE s.token = $1 AND s.expires_at > now() AND u.status = 'active'
      ORDER BY m.tenant_id LIMIT 1
    `, [storedSessionToken(token)])
    const row = rows[0]
    return row ? { token, expiresAt: new Date(row.expires_at).toISOString(), user: databaseWebUser(row), ...sessionWorkspace(row) } : null
  }
  if (process.env.NODE_ENV === 'production' || !token.startsWith('dev-mobile-')) return null
  if (!developmentWebTokens.has(token)) return null
  const session = getPrototypeMobileSession(token)
  if (!session) developmentWebTokens.delete(token)
  const user = session && developmentWebUsers.find(candidate => candidate.id === session.user.id && candidate.email === session.user.email)
  return session && user ? { token, expiresAt: session.expiresAt, user } : null
}

export const revokeWebSession = async (token: string) => {
  await revokeMobileSession(token)
  developmentWebTokens.delete(token)
}
