export interface WebUser {
  id: string
  displayName: string
  email: string
  username: string
  licenseTier: 'national' | 'provincial-partylist' | 'city-district-municipality'
  isSuperadmin?: boolean
  homeLocation?: string
  coverageScope?: 'national' | 'region' | 'locality' | 'province'
  coverageValue?: string
  coverageCode?: string
  provinceCode?: string
  regionCode?: string
}

export interface WebSession {
  token: string
  expiresAt: string
  user: WebUser
}
