export type ClientCoverageKind = 'region' | 'locality' | 'party-list'

export interface ClientOnboardingInput {
  clientName: string
  displayName: string
  email: string
  username: string
  password: string
  coverageKind: ClientCoverageKind
  coverageCode?: string
  partyListId?: string
  electionYear?: number
}

export interface ClientSummary {
  id: string
  clientName: string
  tenantId: string
  workspaceId: string
  userId: string
  displayName: string
  email: string
  username: string
  coverageKind: ClientCoverageKind
  coverageLabel: string
  createdAt: string
}

export interface ClientCoverageOptions {
  regions: { code: string; name: string }[]
  localities: { code: string; name: string; regionCode: string; provinceName?: string }[]
  partyLists: { id: string; name: string; electionYear: number }[]
  geographyDate: string
}
