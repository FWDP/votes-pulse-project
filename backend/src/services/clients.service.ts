import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import bcrypt from 'bcryptjs'
import { dbEnabled, query, runDatabaseTransaction } from '../db'
import { DEFAULT_ELECTION_YEAR, getPartyList, listPartyLists } from './elections.service'
import type { PSGCDataset } from '../types/elections'
import type { ClientCoverageInput, ClientCoverageOptions, ClientOnboardingInput, ClientSummary, CoverageAssignment } from '../../../shared/clients'
import { emailInvitationsAvailable } from './invitationEmail.service'
import { deliverInvitation, prepareInvitation } from './invitations.service'

export class ClientOnboardingError extends Error {
  constructor(message: string, readonly status = 400) { super(message) }
}

const reference = JSON.parse(readFileSync(path.resolve(
  process.cwd(), 'backend/src/data/reference/psgc-localities-2025.json',
), 'utf8')) as PSGCDataset & { metadata: { datasetDate: string } }
const units = new Map(reference.data.map(unit => [unit.code, unit]))

export function getClientCoverageOptions(): ClientCoverageOptions {
  return {
    emailInvitationsAvailable: emailInvitationsAvailable(),
    geographyDate: reference.metadata.datasetDate,
    regions: reference.data.filter(unit => unit.type === 'region')
      .map(unit => ({ code: unit.code, name: unit.name })),
    localities: reference.data.filter(unit => unit.type === 'city' || unit.type === 'municipality')
      .map(unit => ({
        code: unit.code, name: unit.name, regionCode: `${unit.code.slice(0, 2)}00000000`,
        provinceName: units.get(unit.parentCode)?.type === 'province' ? units.get(unit.parentCode)!.name : undefined,
      })),
    partyLists: listPartyLists().map(party => ({
      id: party.id, name: party.acronym ? `${party.acronym} · ${party.officialName}` : party.officialName,
      electionYear: party.electionYear,
    })),
  }
}

export function validateClientOnboarding(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ClientOnboardingError('Client details are required.')
  const input = value as Partial<ClientOnboardingInput>
  const text = (field: 'clientName' | 'displayName' | 'email' | 'username', max: number) => {
    const value = input[field]
    if (typeof value !== 'string' || !value.trim() || value.trim().length > max) {
      throw new ClientOnboardingError(`${field} is required (maximum ${max} characters).`)
    }
    return value.trim()
  }
  const clientName = text('clientName', 160)
  const displayName = text('displayName', 160)
  const email = text('email', 254).toLowerCase()
  const username = text('username', 160).toLowerCase()
  if (!/^[^\s@<>,;:"\\]+@[^\s@<>,;:"\\]+\.[^\s@<>,;:"\\]+$/.test(email)) throw new ClientOnboardingError('Enter a valid contact email.')
  if (!/^[a-z0-9][a-z0-9._-]{2,159}$/.test(username)) throw new ClientOnboardingError('Username must be 3–160 letters, numbers, dots, underscores or hyphens.')
  if (input.sendInvitation !== undefined && typeof input.sendInvitation !== 'boolean') throw new ClientOnboardingError('Invalid invitation delivery choice.')
  const sendInvitation = input.sendInvitation === true
  if (sendInvitation && input.password !== undefined) throw new ClientOnboardingError('Invited clients set their own password; do not supply an initial password.')
  if (!sendInvitation && (typeof input.password !== 'string' || input.password.length < 12 || Buffer.byteLength(input.password, 'utf8') > 72)) {
    throw new ClientOnboardingError('Initial password must contain at least 12 characters and at most 72 UTF-8 bytes.')
  }
  return { clientName, displayName, email, username, password: input.password, sendInvitation, ...validateClientCoverage(input) }
}

export function validateClientCoverage(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ClientOnboardingError('Coverage details are required.')
  const input = value as Partial<ClientCoverageInput>
  const coverageLabel = (assignments: CoverageAssignment[]) => assignments.length === 1 ? assignments[0].label
    : `${assignments.length} assigned ${input.coverageKind === 'region' ? 'regions' : input.coverageKind === 'locality' ? 'cities / municipalities' : 'party-list organizations'}`
  const selectionIds = (multiple: unknown, single: unknown): string[] => {
    if (multiple !== undefined && single !== undefined) throw new ClientOnboardingError('Supply either a selection list or a single selection, not both.')
    const values = multiple ?? (single === undefined ? [] : [single])
    if (!Array.isArray(values) || values.length === 0 || values.length > 2000 || values.some(id => typeof id !== 'string' || !id || id.length > 160)) {
      throw new ClientOnboardingError('Select at least one valid coverage option (maximum 2,000 selections).')
    }
    return [...new Set(values)] as string[]
  }
  if (input.coverageKind === 'party-list') {
    if (input.electionYear !== DEFAULT_ELECTION_YEAR || input.coverageCode !== undefined || input.coverageCodes !== undefined) {
      throw new ClientOnboardingError('Select party-list organizations and their election year; geographic coverage must be empty.')
    }
    const assignments: CoverageAssignment[] = selectionIds(input.partyListIds, input.partyListId).map(id => {
      const party = getPartyList(id, input.electionYear)
      if (!party) throw new ClientOnboardingError('Unknown party-list organization.')
      return { id: party.id, label: party.acronym || party.officialName, electionYear: party.electionYear }
    })
    return {
      coverageKind: 'party-list' as const, coverageScope: 'party-list',
      coverageLabel: coverageLabel(assignments), coverageCode: null,
      coverageAssignments: assignments,
      regionCode: null, provinceCode: null, partyListId: assignments[0].id, electionYear: input.electionYear,
      licenseTier: 'provincial-partylist',
    }
  }
  if (input.coverageKind !== 'region' && input.coverageKind !== 'locality') throw new ClientOnboardingError('Select regional, city/municipality, or party-list coverage.')
  if (input.partyListId !== undefined || input.partyListIds !== undefined || input.electionYear != null) throw new ClientOnboardingError('Party-list settings are only allowed for party-list coverage.')
  const assignments: CoverageAssignment[] = selectionIds(input.coverageCodes, input.coverageCode).map(id => {
    const unit = units.get(id)
    if (!unit || (input.coverageKind === 'region' ? unit.type !== 'region' : !['city', 'municipality'].includes(unit.type))) {
      throw new ClientOnboardingError('Select valid PSGC areas for the coverage type.')
    }
    const parent = units.get(unit.parentCode)
    return {
      id: unit.code, label: unit.name, regionCode: `${unit.code.slice(0, 2)}00000000`,
      geographicLevel: unit.type === 'region' ? 'reg' : unit.type === 'municipality' ? 'mun' : 'city',
      ...(parent?.type === 'province' ? { provinceCode: parent.code } : {}),
    }
  })
  return {
    coverageKind: input.coverageKind, coverageScope: input.coverageKind,
    coverageLabel: coverageLabel(assignments), coverageCode: assignments[0].id,
    coverageAssignments: assignments,
    regionCode: assignments[0].regionCode!,
    provinceCode: assignments[0].provinceCode ?? null,
    partyListId: null, electionYear: null,
    licenseTier: input.coverageKind === 'region' ? 'national' : 'city-district-municipality',
  }
}

const summary = (row: Record<string, any>): ClientSummary => ({
  id: row.id, clientName: row.client_name, tenantId: row.tenant_id,
  workspaceId: row.workspace_id, userId: row.user_id, displayName: row.display_name,
  email: row.email, username: row.username, coverageKind: row.coverage_kind,
  coverageLabel: row.coverage_value, createdAt: new Date(row.created_at).toISOString(),
  coverageAssignments: row.coverage_assignments,
  accountStatus: row.account_status,
  ...(row.invitation_expires_at && { invitation: {
    status: row.account_status === 'active' ? 'accepted' : row.invitation_revoked_at ? 'revoked'
      : new Date(row.invitation_expires_at).getTime() < Date.now() ? 'expired' : row.invitation_delivery_status,
    expiresAt: new Date(row.invitation_expires_at).toISOString(),
    ...(row.invitation_sent_at && { sentAt: new Date(row.invitation_sent_at).toISOString() }),
  } }),
})

const clientSelection = `SELECT c.*, t.name AS client_name, u.display_name, u.email, u.username, u.coverage_value, u.coverage_assignments,
      CASE WHEN t.status='active' THEN u.status ELSE 'inactive' END AS account_status,
      i.expires_at AS invitation_expires_at, i.delivery_status AS invitation_delivery_status, i.sent_at AS invitation_sent_at, i.revoked_at AS invitation_revoked_at
    FROM clients c JOIN tenants t ON t.id = c.tenant_id JOIN users u ON u.id = c.user_id
    LEFT JOIN LATERAL (SELECT expires_at, delivery_status, sent_at, revoked_at FROM client_invitations
      WHERE client_id=c.id ORDER BY created_at DESC, id DESC LIMIT 1) i ON true`

export async function listClients(): Promise<ClientSummary[]> {
  if (!dbEnabled) throw new ClientOnboardingError('Client management requires a configured database.', 503)
  const { rows } = await query(clientSelection + ' ORDER BY c.created_at DESC, c.id')
  return rows.map(summary)
}

async function lockClient(client: { query: (sql: string, values?: any[]) => Promise<any> }, id: string) {
  const { rows } = await client.query('SELECT * FROM clients WHERE id=$1 FOR UPDATE', [id])
  if (!rows[0]) throw new ClientOnboardingError('Client not found.', 404)
  // Match session issuance: lock the user before the tenant to avoid deadlocks.
  await client.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [rows[0].user_id])
  await client.query('SELECT id FROM tenants WHERE id=$1 FOR UPDATE', [rows[0].tenant_id])
  return rows[0]
}

export async function updateClientCoverage(id: string, value: unknown): Promise<ClientSummary> {
  const input = validateClientCoverage(value)
  if (!dbEnabled) throw new ClientOnboardingError('Client management requires a configured database.', 503)
  return runDatabaseTransaction(async client => {
    const row = await lockClient(client, id)
    await client.query(`UPDATE users SET coverage_scope=$1, coverage_code=$2, coverage_value=$3, home_location=$3,
      region_code=$4, province_code=$5, party_list_id=$6, election_year=$7, license_tier=$8, coverage_assignments=$9::jsonb
      WHERE id=$10`, [input.coverageScope, input.coverageCode, input.coverageLabel, input.regionCode,
      input.provinceCode, input.partyListId, input.electionYear, input.licenseTier, JSON.stringify(input.coverageAssignments), row.user_id])
    await client.query('UPDATE clients SET coverage_kind=$1 WHERE id=$2', [input.coverageKind, id])
    // Require a fresh sign-in so browser/mobile profiles cannot retain old assignments.
    await client.query('DELETE FROM sessions WHERE user_id=$1', [row.user_id])
    const result = await client.query(clientSelection + ' WHERE c.id=$1', [id])
    return summary(result.rows[0])
  })
}

export async function updateClientStatus(id: string, value: unknown): Promise<ClientSummary> {
  const status = value && typeof value === 'object' && !Array.isArray(value) ? (value as { status?: unknown }).status : undefined
  if (status !== 'active' && status !== 'inactive') throw new ClientOnboardingError('Choose active or inactive client status.')
  if (!dbEnabled) throw new ClientOnboardingError('Client management requires a configured database.', 503)
  return runDatabaseTransaction(async client => {
    const row = await lockClient(client, id)
    await client.query('UPDATE tenants SET status=$1 WHERE id=$2', [status, row.tenant_id])
    // Disable the client workspace as a whole and invalidate existing credentials.
    // Re-enabling a pending invitation never activates the user without a password.
    await client.query(`DELETE FROM sessions WHERE user_id IN
      (SELECT user_id FROM memberships WHERE tenant_id=$1)`, [row.tenant_id])
    if (status === 'inactive') await client.query(`UPDATE client_invitations SET revoked_at=now()
      WHERE client_id=$1 AND accepted_at IS NULL AND revoked_at IS NULL`, [id])
    const result = await client.query(clientSelection + ' WHERE c.id=$1', [id])
    return summary(result.rows[0])
  })
}

export async function createClient(value: unknown, createdBy: string): Promise<ClientSummary> {
  const input = validateClientOnboarding(value)
  if (!dbEnabled) throw new ClientOnboardingError('Client onboarding requires a configured database.', 503)
  if (input.sendInvitation && !emailInvitationsAvailable()) throw new ClientOnboardingError('Email invitations are not configured. Choose manual setup or configure email delivery first.', 503)
  const passwordHash = input.sendInvitation ? null : await bcrypt.hash(input.password!, 12)
  const id = randomUUID()
  const tenantId = `tenant-${id}`, workspaceId = `workspace-${id}`, userId = `user-${id}`
  const slug = `client-${id}`
  try {
    const prepared = await runDatabaseTransaction(async client => {
      await client.query('INSERT INTO tenants (id, slug, name, status) VALUES ($1, $2, $3, $4)', [tenantId, slug, input.clientName, 'active'])
      await client.query(`INSERT INTO users (id, username, email, display_name, status, password_hash,
        license_tier, home_location, coverage_scope, coverage_value, coverage_code, province_code, region_code, party_list_id, election_year, coverage_assignments)
        VALUES ($1,$2,$3,$4,$15,$5,$6,$7,$8,$7,$9,$10,$11,$12,$13,$14)`,
      [userId, input.username, input.email, input.displayName, passwordHash, input.licenseTier,
        input.coverageLabel, input.coverageScope, input.coverageCode, input.provinceCode, input.regionCode, input.partyListId, input.electionYear, JSON.stringify(input.coverageAssignments), input.sendInvitation ? 'invited' : 'active'])
      await client.query('INSERT INTO workspaces (id, tenant_id, slug, name, product) VALUES ($1,$2,$3,$4,$5)',
        [workspaceId, tenantId, 'sentiment', `${input.clientName} workspace`, 'votes'])
      // Client administrators cannot provision other tenants or become platform superadmins.
      await client.query(`INSERT INTO memberships (id, tenant_id, user_id, role, status, workspace_ids)
        VALUES ($1,$2,$3,'administrator','active',$4)`, [`membership-${id}`, tenantId, userId, JSON.stringify([workspaceId])])
      const { rows } = await client.query(`INSERT INTO clients (id, tenant_id, workspace_id, user_id, coverage_kind, created_by)
        VALUES ($1,$2,$3,$4,$5,$6) RETURNING created_at`, [id, tenantId, workspaceId, userId, input.coverageKind, createdBy])
      const invitation = input.sendInvitation ? await prepareInvitation(client, id, userId, createdBy) : undefined
      const result: ClientSummary = {
        id, clientName: input.clientName, tenantId, workspaceId, userId,
        displayName: input.displayName, email: input.email, username: input.username,
        coverageKind: input.coverageKind, coverageLabel: input.coverageLabel,
        coverageAssignments: input.coverageAssignments,
        createdAt: new Date(rows[0].created_at).toISOString(),
        accountStatus: input.sendInvitation ? 'invited' : 'active',
      }
      return { result, invitation }
    })
    if (prepared.invitation) prepared.result.invitation = await deliverInvitation(prepared.invitation, prepared.result)
    return prepared.result
  } catch (error) {
    if ((error as { code?: string }).code === '23505') throw new ClientOnboardingError('That username or email is already in use.', 409)
    throw error
  }
}
