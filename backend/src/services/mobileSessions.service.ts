import { randomUUID } from 'node:crypto'
import bcrypt from 'bcryptjs'

import type { MobileSession, MobileSessionUser } from '../../../shared/mobileSessions'
import { dbEnabled, query } from '../db'
import { storedSessionToken } from './sessionTokens'
import { issueDatabaseSession } from './sessionIssuance.service'

type StoredSession = MobileSession & { expiresAt: string }

const prototypeTenantId = process.env.MOBILE_PROTOTYPE_TENANT_ID || 'tenant-ramon-de-la-cruz-office'
const prototypeWorkspaceId = process.env.MOBILE_PROTOTYPE_WORKSPACE_ID || 'workspace-constituent-sentiment'

const sessions = (() => {
    const root = globalThis as typeof globalThis & {
        __votesMobileSessions?: Map<string, StoredSession>
    }
    root.__votesMobileSessions ??= new Map()
    return root.__votesMobileSessions
})()

const prototypeUsers: Record<string, Omit<MobileSessionUser, 'email'>> = {
    'superadmin@example.test': {
        id: 'user-superadmin-local',
        displayName: 'Super Admin',
        coverageLabel: 'National coverage',
        role: 'superadmin',
        tenantId: prototypeTenantId,
        workspaceId: prototypeWorkspaceId,
    },
    'field@example.test': {
        id: 'mobile-field-reporter-local',
        displayName: 'Field Reporter',
        coverageLabel: 'Municipality of Marilao',
        coverageCode: '0301411000',
        regionCode: '0300000000',
        regionName: 'Region III (Central Luzon)',
        provinceCode: '0301400000',
        provinceName: 'Bulacan',
        localityName: 'Marilao',
        localityType: 'municipality',
        role: 'field-reporter',
        tenantId: prototypeTenantId,
        workspaceId: prototypeWorkspaceId,
    },
    'marilao@example.test': {
        id: 'user-marilao-local',
        displayName: 'Marilao User',
        coverageLabel: 'Municipality of Marilao',
        coverageCode: '0301411000',
        regionCode: '0300000000',
        regionName: 'Region III (Central Luzon)',
        provinceCode: '0301400000',
        provinceName: 'Bulacan',
        localityName: 'Marilao',
        localityType: 'municipality',
        role: 'field-coordinator',
        tenantId: prototypeTenantId,
        workspaceId: prototypeWorkspaceId,
    },
}

const createPrototypeMobileSession = (
    email: string,
    password: string,
): MobileSession => {
    if (process.env.NODE_ENV === 'production' || dbEnabled || process.env.MOBILE_AUTH_PROTOTYPE_ONLY !== 'true') {
        throw new Error('Invalid email or password.')
    }

    const expectedPassword = process.env.MOBILE_PROTOTYPE_PASSWORD
    if (!expectedPassword || password !== expectedPassword) throw new Error('Invalid email or password.')

    const normalizedEmail = email.trim().toLowerCase()
    const profile = prototypeUsers[normalizedEmail]
    if (!profile) throw new Error('Invalid email or password.')
    const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24 * 7).toISOString()
    const session: StoredSession = {
        token: `dev-mobile-${randomUUID()}`,
        expiresAt,
        mode: 'connected',
        user: { ...profile, email: normalizedEmail },
    }
    sessions.set(session.token, session)
    return session
}

export const createMobileSession = async (
    email: string,
    password: string,
): Promise<MobileSession> => {
    const normalizedEmail = email.trim().toLowerCase()
    if (Buffer.byteLength(password, 'utf8') > 72) throw new Error('Invalid email or password.')
    if (!dbEnabled) return createPrototypeMobileSession(normalizedEmail, password)

    const selection = `
        SELECT u.id, u.email, u.display_name, u.password_hash, u.home_location,
          u.coverage_code, u.province_code, u.region_code,
          m.tenant_id, m.role, w.id AS workspace_id
        FROM users u
        JOIN memberships m ON m.user_id=u.id AND m.status='active'
        JOIN tenants t ON t.id=m.tenant_id AND t.status='active'
        JOIN LATERAL (SELECT id FROM workspaces WHERE tenant_id=m.tenant_id
          AND (m.workspace_ids IS NULL OR m.workspace_ids='null'::jsonb OR m.workspace_ids ? id)
          ORDER BY id LIMIT 1) w ON true
        WHERE lower(u.email)=$1 AND u.status='active'
        ORDER BY m.tenant_id LIMIT 1
    `
    const { rows } = await query(selection, [normalizedEmail])
    const candidate = rows[0]
    if (!candidate?.password_hash || !await bcrypt.compare(password, candidate.password_hash)) throw new Error('Invalid email or password.')
    const { token, expiresAt, profile: row } = await issueDatabaseSession(candidate.id, candidate.password_hash, async client =>
        (await client.query(selection + ' FOR SHARE OF m, t', [normalizedEmail])).rows[0])
    const role = String(row.role).toLowerCase()
    return {
        token, expiresAt, mode: 'connected', user: {
            id: row.id, email: row.email, displayName: row.display_name ?? row.email,
            coverageLabel: row.home_location ?? 'Assigned field coverage',
            coverageCode: row.coverage_code ?? undefined, provinceCode: row.province_code ?? undefined, regionCode: row.region_code ?? undefined,
            role: role === 'superadmin' ? 'superadmin' : ['owner', 'administrator'].includes(role) ? 'field-coordinator' : 'field-reporter',
            tenantId: row.tenant_id, workspaceId: row.workspace_id,
        },
    }
}

export const getPrototypeMobileSession = (token: string): MobileSession | null => {
    if (process.env.NODE_ENV === 'production' || dbEnabled) return null
    const session = sessions.get(token)
    if (!session) return null
    if (Date.parse(session.expiresAt) <= Date.now()) {
        sessions.delete(token)
        return null
    }
    return session
}

// Only server-owned profiles may be passed here; never use request body profiles.
export const createDevelopmentMobileSession = (user: MobileSessionUser): MobileSession => {
    if (dbEnabled || process.env.NODE_ENV === 'production') {
        throw new Error('Development sessions require nonproduction mode without a database.')
    }
    const session: StoredSession = {
        token: `dev-mobile-${randomUUID()}`,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
        mode: 'connected',
        user,
    }
    sessions.set(session.token, session)
    return session
}

export const revokeMobileSession = async (token: string) => {
    sessions.delete(token)
    if (dbEnabled && token.startsWith('mobile-')) {
        await query('DELETE FROM sessions WHERE token = $1', [storedSessionToken(token)])
    }
}
