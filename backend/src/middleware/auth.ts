import type { NextFunction, Request, Response } from 'express'
import { dbEnabled, query } from '../db'
import { getPrototypeMobileSession } from '../services/mobileSessions.service'
import { storedSessionToken } from '../services/sessionTokens'

export interface AuthUser {
  id?: string
  userId?: string
  email?: string
  displayName?: string
  isSuperadmin?: boolean
  roles?: string[]
  tenantId?: string
  workspaceId?: string
  coverageLabel?: string
  coverageCode?: string
  role?: string
  [key: string]: any
}

export type AuthRequest = Request & {
  auth?: { user?: AuthUser }
  user?: AuthUser
  session?: { user?: AuthUser }
}

const normalizeUser = (value: unknown): AuthUser | null => {
  if (!value || typeof value !== 'object') return null

  const user = value as Record<string, unknown>
  const id = typeof user.id === 'string' ? user.id : typeof user.userId === 'string' ? user.userId : typeof user.user_id === 'string' ? user.user_id : undefined
  const email = typeof user.email === 'string' ? user.email : undefined
  const displayName = typeof user.displayName === 'string' ? user.displayName : undefined
  const role = typeof user.role === 'string' ? user.role.toLowerCase() : undefined
  const roles = Array.isArray(user.roles) ? user.roles.filter(value => typeof value === 'string') : []

  if (!id && !email && !displayName) return null

  return {
    ...user,
    id: id ?? email ?? 'local-user',
    email,
    displayName: displayName ?? email ?? 'Local User',
    isSuperadmin: Boolean(
      user.isSuperadmin ||
      role === 'superadmin' ||
      roles.some(value => value.toLowerCase() === 'superadmin'),
    ),
  }
}

const resolveBearerUser = async (token: string): Promise<AuthUser | null> => {
  const prototypeSession = getPrototypeMobileSession(token)
  if (prototypeSession) return prototypeSession.user

  if (!dbEnabled) return null

  const { rows } = await query(`
    SELECT u.id, u.email, u.display_name, u.coverage_scope, u.coverage_code, u.coverage_value, u.coverage_assignments,
      u.party_list_id, u.election_year, m.tenant_id, m.role,
      w.id AS workspace_id
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    JOIN memberships m ON m.user_id = u.id AND m.status = 'active'
    JOIN tenants t ON t.id=m.tenant_id AND t.status='active'
    LEFT JOIN LATERAL (SELECT id FROM workspaces WHERE tenant_id=m.tenant_id
      AND (m.workspace_ids IS NULL OR m.workspace_ids='null'::jsonb OR m.workspace_ids ? id)
      ORDER BY id LIMIT 1) w ON true
    WHERE s.token = $1 AND s.expires_at > now() AND u.status = 'active'
    ORDER BY m.tenant_id
    LIMIT 1
  `, [storedSessionToken(token)])
  const row = rows[0]
  if (!row) return null

  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    tenantId: row.tenant_id,
    workspaceId: row.workspace_id,
    role: row.role,
    isSuperadmin: String(row.role).toLowerCase() === 'superadmin',
    coverageScope: row.coverage_scope, coverageCode: row.coverage_code,
    coverageValue: row.coverage_value,
    coverageAssignments: row.coverage_assignments, partyListId: row.party_list_id, electionYear: row.election_year,
  }
}

export const parseBearerToken = (authorization: string): string | undefined => {
  // A session token is capped well below Node's header limit. Requiring exactly
  // one separator avoids regex backtracking and ambiguous whitespace handling.
  if (authorization.length < 8 || authorization.length > 4_103) return undefined
  if (authorization.slice(0, 7).toLowerCase() !== 'bearer ') return undefined
  const token = authorization.slice(7)
  if (!token) return undefined
  for (let index = 0; index < token.length; index += 1) {
    const code = token.charCodeAt(index)
    if (code <= 32 || code === 127) return undefined
  }
  return token
}

export const requireSession = async (req: AuthRequest, res: Response, next: NextFunction) => {
  res.setHeader('Cache-Control', 'no-store')
  const existingUser = normalizeUser(req.auth?.user) ?? normalizeUser(req.user) ?? normalizeUser(req.session?.user)

  if (existingUser) {
    req.auth = { ...(req.auth ?? {}), user: existingUser }
    return next()
  }

  const authorization = req.get('authorization') ?? ''
  const bearerToken = parseBearerToken(authorization)
  if (bearerToken) {
    try {
      const bearerUser = await resolveBearerUser(bearerToken)
      if (bearerUser) {
        req.auth = { user: normalizeUser(bearerUser) ?? bearerUser }
        return next()
      }
    } catch {
      return res.status(503).json({ error: 'Unable to validate session' })
    }
  }

  return res.status(401).json({ error: 'Unauthorized' })
}
