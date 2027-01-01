import type { CoverageAssignment } from './clients'

export interface WebUser {
  id: string
  displayName: string
  email: string
  username: string
  licenseTier: 'national' | 'provincial-partylist' | 'city-district-municipality'
  isSuperadmin?: boolean
  role?: string
  homeLocation?: string
  coverageScope?: 'national' | 'region' | 'locality' | 'province' | 'party-list'
  coverageValue?: string
  coverageCode?: string
  provinceCode?: string
  regionCode?: string
  partyListId?: string
  electionYear?: number
  coverageAssignments?: CoverageAssignment[]
}

export interface WebSession {
  token: string
  expiresAt: string
  user: WebUser
  tenant?: { id: string; slug: string; name: string }
  workspace?: { id: string; slug: string; name: string; product: string }
}
