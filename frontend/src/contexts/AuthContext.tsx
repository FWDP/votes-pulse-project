import React, { createContext, useContext, useMemo, useState } from 'react'
import {
  getLicenseTierDefinition,
  inferLicenseTier,
  type LicenseTier,
} from '../config/licenseTiers'
import type { GeographySelection } from '../types/geography'
import type { WebSession } from '../../../shared/webAuth'
import type { CoverageAssignment } from '../../../shared/clients'
import { createWebSession, getWebSession, revokeWebSession, SessionRequestError } from '../services/authApi'
import { geographyForAssignment, isSameGeography } from '../utils/geography'

export type TestUser = {
  id: string
  displayName: string
  email: string
  licenseTier: LicenseTier
  isSuperadmin?: boolean
  homeLocation?: 'Navotas' | 'Cavite' | 'Lucena City' | 'Marilao, Bulacan' | string
  coverageScope?: 'national' | 'region' | 'locality' | 'province' | 'party-list'
  coverageValue?: string
  coverageCode?: string
  provinceCode?: string
  regionCode?: string
  partyListId?: string
  electionYear?: number
  coverageAssignments?: CoverageAssignment[]
}

export const TEST_USERS: TestUser[] = [
  {
    id: 'user-superadmin-local',
    displayName: 'Super Admin',
    email: 'superadmin@example.test',
    licenseTier: 'national',
    isSuperadmin: true,
  },
  {
    id: 'user-navotas-local',
    displayName: 'Navotas User',
    email: 'navotas@example.test',
    licenseTier: 'city-district-municipality',
    homeLocation: 'Navotas',
    coverageScope: 'locality',
    coverageValue: 'Navotas',
    coverageCode: '1380900000',
  },
  {
    id: 'user-cavite-local',
    displayName: 'Cavite User',
    email: 'cavite@example.test',
    licenseTier: 'provincial-partylist',
    homeLocation: 'Cavite',
    coverageScope: 'province',
    coverageValue: 'Cavite',
    coverageCode: '0402100000',
  },
  {
    id: 'user-lucena-local',
    displayName: 'Lucena City User',
    email: 'lucena@example.test',
    licenseTier: 'city-district-municipality',
    homeLocation: 'Lucena City',
    coverageScope: 'locality',
    coverageValue: 'Lucena City',
    coverageCode: '0431200000',
  },
  {
    id: 'user-marilao-local',
    displayName: 'Marilao User',
    email: 'marilao@example.test',
    licenseTier: 'city-district-municipality',
    homeLocation: 'Marilao, Bulacan',
    coverageScope: 'locality',
    coverageValue: 'Marilao, Bulacan',
    coverageCode: '0301411000',
    provinceCode: '0301400000',
  },
  {
    id: 'user-quezon-city-local',
    displayName: 'Quezon City User',
    email: 'quezoncity@example.test',
    licenseTier: 'city-district-municipality',
    homeLocation: 'Quezon City',
    coverageScope: 'locality',
    coverageValue: 'Quezon City',
    coverageCode: '1381300000',
    regionCode: '1300000000',
  },
]

export const inferRegionCode = (code?: string): string | undefined => {
  if (!code || !/^\d{10}$/.test(code)) return undefined
  return `${code.slice(0, 2)}00000000`
}

export const getUserLicenseTier = (user?: Partial<TestUser>): LicenseTier =>
  user?.licenseTier ?? inferLicenseTier(user ?? {})

export const getUserLicenseLabel = (user?: Partial<TestUser>) =>
  getLicenseTierDefinition(getUserLicenseTier(user)).label

export const getCoverageRestriction = (user?: Partial<TestUser>) => {
  if (
    !user?.homeLocation ||
    user.isSuperadmin ||
    user.coverageScope === 'party-list' ||
    (getUserLicenseTier(user) === 'national' && user.coverageScope !== 'region')
  ) return null

  const matched = TEST_USERS.find(candidate => candidate.homeLocation === user.homeLocation)
  const coverageScope = user.coverageScope ?? matched?.coverageScope ?? 'locality'
  const coverageCode = user.coverageCode ?? matched?.coverageCode ?? user.coverageValue ?? ''
  const provinceValue = user.provinceCode ?? matched?.provinceCode ?? undefined
  const regionValue = user.regionCode ?? matched?.regionCode ?? inferRegionCode(coverageCode)

  if (!coverageCode && !regionValue) return null

  return {
    field: coverageScope,
    value: coverageCode || regionValue || '',
    provinceValue: provinceValue || undefined,
    regionValue: regionValue || undefined,
  }
}

export const getCoverageLabel = (user?: Partial<TestUser>) => {
  if (user?.coverageScope === 'party-list' && !user.isSuperadmin) return `Party-list: ${user.coverageValue ?? user.homeLocation}`
  if (
    !user ||
    user.isSuperadmin ||
    (getUserLicenseTier(user) === 'national' && user.coverageScope !== 'region')
  ) return 'National coverage'

  switch (user.homeLocation) {
    case 'Navotas':
      return 'Coverage: City of Navotas'
    case 'Cavite':
      return 'Coverage: Cavite Province'
    case 'Lucena City':
      return 'Coverage: City of Lucena'
    case 'Marilao, Bulacan':
      return 'Coverage: Municipality of Marilao'
    case 'Quezon City':
      return 'Coverage: Quezon City'
    default:
      return `Coverage: ${user.homeLocation ?? 'Assigned area'}`
  }
}

export const getAssignedGeographySelection = (user?: Partial<TestUser>): GeographySelection => {
  if (!user?.isSuperadmin && (user?.coverageAssignments?.length ?? 0) > 1 &&
      (user?.coverageScope === 'region' || user?.coverageScope === 'locality' || user?.coverageScope === 'party-list')) {
    return { region: '', province: '', district: '', locality: '', coverage: { kind: user.coverageScope, areas: user.coverageAssignments! } }
  }
  if (
    !user?.homeLocation ||
    user.isSuperadmin ||
    user.coverageScope === 'party-list' ||
    (getUserLicenseTier(user) === 'national' && user.coverageScope !== 'region')
  ) {
    return { region: '', province: '', district: '', locality: '' }
  }

  const regionCode = user.regionCode ?? inferRegionCode(user.coverageCode) ?? inferRegionCode(user.provinceCode) ?? ''

  switch (user.homeLocation) {
    case 'Navotas':
      return {
        region: '1300000000',
        province: '',
        district: '',
        locality: '1380900000',
      }
    case 'Cavite':
      return {
        region: '0400000000',
        province: '0402100000',
        district: '',
        locality: '',
      }
    case 'Lucena City':
      return {
        region: '0400000000',
        province: '',
        district: '',
        locality: '0431200000',
      }
    case 'Marilao, Bulacan':
      return {
        region: '0300000000',
        province: '0301400000',
        district: '',
        locality: '0301411000',
      }
    case 'Quezon City':
      return {
        region: '1300000000',
        province: '',
        district: '',
        locality: '1381300000',
      }
    default:
      if (!user.coverageScope) {
        return { region: '', province: '', district: '', locality: '' }
      }
      if (user.coverageScope === 'region') {
        return {
          region: user.coverageCode || regionCode,
          province: '',
          district: '',
          locality: '',
        }
      }
      if (user.coverageScope === 'province') {
        return {
          region: user.regionCode || regionCode,
          province: user.coverageCode || '',
          district: '',
          locality: '',
        }
      }
      return {
        region: user.regionCode || regionCode,
        province: user.provinceCode || '',
        district: '',
        locality: user.coverageCode || '',
      }
  }
}

export const hasCoverageLock = (user?: Partial<TestUser>) => Boolean(
  user?.homeLocation &&
  !user?.isSuperadmin &&
  (getUserLicenseTier(user) !== 'national' || user.coverageScope === 'region'),
)

export function isWithinAssignedCoverage(user: Partial<TestUser>, geography: GeographySelection): boolean {
  if (isSameGeography(geography, getAssignedGeographySelection(user))) return true
  if ((user.coverageScope === 'region' || user.coverageScope === 'locality' || user.coverageScope === 'party-list') &&
      user.coverageAssignments?.some(area => isSameGeography(geography, geographyForAssignment(user.coverageScope as 'region' | 'locality' | 'party-list', area)))) return true
  return false
}

const AuthContext = createContext<any>(null)
const SESSION_TOKEN_KEY = 'votes-session-token'

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<WebSession | null>(null)
  const [authLoading, setAuthLoading] = useState(true)
  const [signOutError, setSignOutError] = useState<string | null>(null)
  const generation = React.useRef(0)
  const user = session?.user ?? null

  const clearSession = () => {
    generation.current += 1
    setSession(null)
    try { window.sessionStorage.removeItem(SESSION_TOKEN_KEY) } catch { /* Storage may be disabled. */ }
  }

  React.useEffect(() => {
    const controller = new AbortController()
    let token: string | null = null
    try {
      // Old account selections and client-created profiles are not credentials.
      window.localStorage.removeItem('votes-user-id')
      window.localStorage.removeItem('votes-users')
      token = window.sessionStorage.getItem(SESSION_TOKEN_KEY)
    } catch { /* Sign-in still works without browser storage. */ }
    if (!token) {
      setAuthLoading(false)
      return () => controller.abort()
    }
    void getWebSession(token, controller.signal)
      .then(restored => { if (!controller.signal.aborted) setSession(restored) })
      .catch(() => { if (!controller.signal.aborted) clearSession() })
      .finally(() => { if (!controller.signal.aborted) setAuthLoading(false) })
    return () => controller.abort()
  }, [])

  const signIn = async (username: string, password: string) => {
    const attempt = ++generation.current
    const authenticated = await createWebSession(username, password)
    if (attempt !== generation.current) {
      await revokeWebSession(authenticated.token)
      return
    }
    try { window.sessionStorage.setItem(SESSION_TOKEN_KEY, authenticated.token) } catch { /* Memory-only session. */ }
    setSession(authenticated)
  }

  const signOut = async () => {
    const token = session?.token
    setSignOutError(null)
    try {
      if (token) await revokeWebSession(token)
      clearSession()
    } catch (error) {
      setSignOutError(error instanceof Error ? error.message : 'Unable to sign out. Please retry.')
    }
  }

  React.useEffect(() => {
    if (!session) return
    const remaining = Date.parse(session.expiresAt) - Date.now()
    if (!Number.isFinite(remaining) || remaining <= 0) { clearSession(); return }
    const timeout = window.setTimeout(clearSession, Math.min(remaining, 2_147_483_647))
    return () => window.clearTimeout(timeout)
  }, [session])

  React.useEffect(() => {
    if (!session?.token) return
    const token = session.token
    const controller = new AbortController()
    let checking = false
    const revalidate = async () => {
      if (checking || document.visibilityState === 'hidden') return
      checking = true
      try {
        const restored = await getWebSession(token, controller.signal)
        if (!controller.signal.aborted) setSession(current => current?.token === token
          ? JSON.stringify(current) === JSON.stringify(restored) ? current : restored : current)
      } catch (error) {
        if (!controller.signal.aborted && error instanceof SessionRequestError && error.status === 401) clearSession()
      } finally { checking = false }
    }
    const timer = window.setInterval(() => void revalidate(), 30_000)
    const onFocus = () => { void revalidate() }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onFocus)
    return () => {
      controller.abort(); window.clearInterval(timer)
      window.removeEventListener('focus', onFocus); document.removeEventListener('visibilitychange', onFocus)
    }
  }, [session?.token])

  const accessibleWorkspaces = useMemo(() => session?.tenant && session.workspace ? [{
    tenant: session.tenant, workspace: session.workspace,
  }] : ([
    {
      tenant: { id: 'tenant-local', slug: 'local', name: 'Local Tenant' },
      workspace: {
        id: 'workspace-local',
        slug: 'local',
        name: 'Local Workspace',
        product: 'votes',
      },
    },
  ]), [session?.tenant, session?.workspace])

  const membershipForTenant = (tenantId: string) => ({ role: user?.isSuperadmin ? 'owner' : 'member', tenantId })

  const value = {
    user,
    authLoading,
    signIn,
    accessibleWorkspaces,
    membershipForTenant,
    signOut,
    signOutError,
    fieldReportsSession: session,
    tenant: session?.tenant,
    workspace: session?.workspace,
    fieldReportsConnecting: authLoading,
    fieldReportsConnectionError: null,
  }

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export const useAuth = () => {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}

export default AuthContext
