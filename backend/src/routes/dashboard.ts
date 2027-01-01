import { Router } from 'express'

import { placeholderDashboard } from '../../../frontend/src/data/placeholderDashboard'
import { createCombinedDashboard } from '../../../frontend/src/data/placeholderDashboard'
import { getClientCoverageOptions } from '../services/clients.service'
import { buildDashboard } from '../services/dashboard.service'
import { requireSession, type AuthRequest } from '../middleware/auth'
import { RequestValidationError } from '../middleware/security'
import { scopedClientDashboard } from '../services/dashboardCoverage.service'
import {
  ElectionQueryError,
  getLegislativeDistrict,
  getPartyList,
  resolveElectionYear,
} from '../services/elections.service'

const router = Router()
router.use(requireSession)

router.get('/', async (req: AuthRequest, res) => {
  const start = String(req.query.start ?? '')
  const end = String(req.query.end ?? '')
  const area = String(req.query.area ?? '')

  if (!start || !end) {
    return res.status(400).json({
      error: 'start and end query parameters are required',
    })
  }
  const startTime = Date.parse(start), endTime = Date.parse(end)
  if (!Number.isFinite(startTime) || !Number.isFinite(endTime) || endTime < startTime || endTime - startTime > 366 * 86400000) {
    return res.status(400).json({ error: 'Use a valid date range of no more than 366 days.' })
  }
  if (!req.auth!.user!.isSuperadmin && req.auth!.user!.coverageScope !== 'national') {
    try { return res.json(scopedClientDashboard(req.auth!.user!, req.query)) }
    catch (error) { return res.status(error instanceof RequestValidationError ? error.status : 400).json({ error: error instanceof RequestValidationError ? error.message : 'Invalid assigned coverage request.' }) }
  }

  if (req.query.coverageCodes !== undefined || req.query.partyListIds !== undefined) {
    const partyMode = req.query.partyListIds !== undefined
    const raw = partyMode ? req.query.partyListIds : req.query.coverageCodes
    const kind = partyMode ? 'party-list' : req.query.coverageKind
    if (typeof raw !== 'string' || !raw || !['region', 'locality', 'party-list'].includes(String(kind)) ||
        (partyMode && req.query.coverageCodes !== undefined) || req.query.area || req.query.partyListId || req.query.legislativeDistrictId || req.query.coverageMode === 'legislative') {
      return res.status(400).json({ error: 'Invalid combined coverage selection.' })
    }
    try {
      const ids = [...new Set(raw.split(','))]
      if (ids.length > 2000) throw new Error('Too many selections')
      const options = getClientCoverageOptions()
      const choices = kind === 'party-list' ? options.partyLists.map(party => ({ id: party.id, label: party.name, electionYear: party.electionYear }))
        : kind === 'region' ? options.regions.map(region => ({ id: region.code, label: region.name, regionCode: region.code }))
          : options.localities.map(locality => ({ id: locality.code, label: locality.name, regionCode: locality.regionCode }))
      const areas = ids.map(id => {
        const choice = choices.find(choice => choice.id === id)
        if (!choice) throw new Error('Unknown coverage')
        return choice
      })
      resolveElectionYear(req.query.electionYear)
      // Until a multi-search connector exists, combined metrics are explicitly
      // simulated rather than silently returning an unfiltered national feed.
      return res.json(createCombinedDashboard({ kind: kind as 'region' | 'locality' | 'party-list', areas }))
    } catch {
      return res.status(400).json({ error: 'Unknown coverage selection or unsupported election year.' })
    }
  }

  let electionYear: number
  let coverageMode: 'administrative' | 'legislative'
  let legislativeDistrict: ReturnType<typeof getLegislativeDistrict>
  let partyList: ReturnType<typeof getPartyList>

  try {
    electionYear = resolveElectionYear(req.query.electionYear)
    const requestedMode = String(req.query.coverageMode ?? 'administrative')
    if (requestedMode !== 'administrative' && requestedMode !== 'legislative') {
      throw new ElectionQueryError('coverageMode must be administrative or legislative')
    }
    coverageMode = requestedMode

    const legislativeDistrictId = String(req.query.legislativeDistrictId ?? '')
    if (coverageMode === 'legislative' && !legislativeDistrictId) {
      throw new ElectionQueryError('legislativeDistrictId is required for legislative coverage')
    }
    legislativeDistrict = legislativeDistrictId
      ? getLegislativeDistrict(legislativeDistrictId, electionYear)
      : undefined
    if (legislativeDistrictId && !legislativeDistrict) {
      throw new ElectionQueryError('Unknown legislativeDistrictId for the selected election year')
    }

    const partyListId = String(req.query.partyListId ?? '')
    partyList = partyListId ? getPartyList(partyListId, electionYear) : undefined
    if (partyListId && !partyList) {
      throw new ElectionQueryError('Unknown partyListId for the selected election year')
    }
  } catch (error) {
    if (error instanceof ElectionQueryError) {
      return res.status(400).json({ error: error.message })
    }
    throw error
  }

  const electionCoverage = {
    electionYear,
    coverageMode,
    ...(area ? { administrativeArea: area } : {}),
    ...(legislativeDistrict ? {
      legislativeDistrict: {
        id: legislativeDistrict.id,
        label: legislativeDistrict.label,
        status: legislativeDistrict.status,
        localityCodes: legislativeDistrict.memberships.map(item => item.localityCode),
      },
    } : {}),
    ...(partyList ? {
      partyListFocus: {
        id: partyList.id,
        rank: partyList.rank,
        officialName: partyList.officialName,
        acronym: partyList.acronym,
      },
    } : {}),
  }

  const resolvedArea = area || (
    legislativeDistrict?.jurisdiction?.name ??
    (legislativeDistrict?.memberships.length === 1
      ? legislativeDistrict.memberships[0].localityName
      : '')
  )

  try {
    const data = await buildDashboard(
      { start, end },
      resolvedArea ? { area: resolvedArea } : {},
    )
    return res.json({ ...data, coverage: electionCoverage })
  } catch (error) {
    console.warn('Dashboard route falling back to placeholder data:', error)

    const scopedFallback = area
      ? {
          ...placeholderDashboard,
          areas: placeholderDashboard.areas.filter((candidate) => {
            const normalized = area.toLowerCase()
            return (
              candidate.id === normalized ||
              candidate.name.toLowerCase().includes(normalized) ||
              candidate.name.toLowerCase().includes(normalized.replace(/[^a-z]+/g, ' '))
            )
          }),
        }
      : placeholderDashboard

    return res.status(200).json({ ...scopedFallback, coverage: electionCoverage })
  }
})

export default router
