import type { AuthUser } from '../middleware/auth'
import { createCombinedDashboard, createPlaceholderDashboard } from '../../../frontend/src/data/placeholderDashboard'
import { getClientCoverageOptions } from './clients.service'
import { getLegislativeDistrict, resolveElectionYear } from './elections.service'
import { RequestValidationError } from '../middleware/security'
import type { CoverageAssignment } from '../../../shared/clients'

export function scopedClientDashboard(user: AuthUser, filters: Record<string, unknown>) {
  const scope = user.coverageScope
  if (!['region', 'locality', 'province', 'party-list'].includes(scope ?? '')) throw new RequestValidationError('No dashboard coverage is assigned.', 403)
  const assigned: CoverageAssignment[] = user.coverageAssignments?.length ? user.coverageAssignments
    : [{ id: scope === 'party-list' ? user.partyListId : user.coverageCode, label: user.coverageValue ?? 'Assigned coverage' }]
  const allowed = new Set(assigned.map(area => area.id).filter(Boolean))
  if (!allowed.size) throw new RequestValidationError('No dashboard coverage is assigned.', 403)
  if (filters.coverageKind !== undefined && filters.coverageKind !== scope) throw new RequestValidationError('Coverage type is outside this account.', 403)
  if (scope === 'party-list' ? filters.area || filters.coverageCodes : filters.partyListId || filters.partyListIds) throw new RequestValidationError('Coverage is outside this account.', 403)
  const raw = scope === 'party-list' ? filters.partyListIds ?? filters.partyListId : filters.coverageCodes ?? filters.area
  if (raw !== undefined && typeof raw !== 'string') throw new RequestValidationError('Invalid coverage selection.')
  const ids = raw ? [...new Set((raw as string).split(','))] : [...allowed]
  if (!ids.length || ids.some(id => !allowed.has(id))) throw new RequestValidationError('Coverage is outside this account.', 403)
  const year = resolveElectionYear(filters.electionYear)
  if (scope === 'party-list' && user.electionYear && year !== user.electionYear) throw new RequestValidationError('Election year is outside this account.', 403)
  if (filters.coverageMode !== undefined && filters.coverageMode !== 'administrative' && filters.coverageMode !== 'legislative') throw new RequestValidationError('Invalid coverage mode.')
  if (filters.coverageMode === 'legislative') {
    const district = typeof filters.legislativeDistrictId === 'string' ? getLegislativeDistrict(filters.legislativeDistrictId, year) : undefined
    if (!district) throw new RequestValidationError('Select a valid legislative district.')
    const permitted = scope === 'region' ? allowed.has(district.region.code)
      : scope === 'locality' ? district.memberships.every(area => allowed.has(area.localityCode))
        : scope === 'province' ? district.memberships.every(area => area.localityCode.startsWith((user.coverageCode ?? assigned[0].id).slice(0, 5))) : false
    if (!permitted) throw new RequestValidationError('District is outside this account.', 403)
  }
  if (scope === 'province') {
    const data = createPlaceholderDashboard({ province: ids[0] })
    return { ...data, simulation: true, areas: [{ ...data.areas[0], id: ids[0], name: user.coverageValue ?? data.areas[0].name }] }
  }
  const options = getClientCoverageOptions()
  const choices: CoverageAssignment[] = scope === 'region' ? options.regions.map(area => ({ id: area.code, label: area.name, regionCode: area.code }))
    : scope === 'locality' ? options.localities.map(area => ({ id: area.code, label: area.name, regionCode: area.regionCode }))
      : options.partyLists.map(party => ({ id: party.id, label: party.name, electionYear: party.electionYear }))
  const areas = ids.map(id => {
    const area = choices.find(area => area.id === id)
    if (!area) throw new RequestValidationError('Assigned coverage could not be resolved.', 403)
    return area
  })
  // A global connector response must never masquerade as scoped client data.
  // Until tenant-specific live searches exist, use explicitly marked simulations.
  return createCombinedDashboard({ kind: scope as 'region' | 'locality' | 'party-list', areas })
}
