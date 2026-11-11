import type { WebUser } from '../../../shared/webAuth'
import { authUsers, authMemberships } from './auth.config'

const coverage: Record<string, Partial<WebUser>> = {
  navotas: { homeLocation: 'Navotas', coverageScope: 'locality', coverageValue: 'Navotas', coverageCode: '1380900000' },
  cavite: { licenseTier: 'provincial-partylist', homeLocation: 'Cavite', coverageScope: 'province', coverageValue: 'Cavite', coverageCode: '0402100000' },
  lucena: { homeLocation: 'Lucena City', coverageScope: 'locality', coverageValue: 'Lucena City', coverageCode: '0431200000' },
  marilao: { homeLocation: 'Marilao, Bulacan', coverageScope: 'locality', coverageValue: 'Marilao, Bulacan', coverageCode: '0301411000', provinceCode: '0301400000' },
  quezoncity: { homeLocation: 'Quezon City', coverageScope: 'locality', coverageValue: 'Quezon City', coverageCode: '1381300000', regionCode: '1300000000' },
}

export const developmentWebUsers: WebUser[] = authUsers.filter(user => user.status === 'active').map(user => {
  const username = user.email.split('@')[0].toLowerCase()
  const isSuperadmin = authMemberships.some(m => m.userId === user.id && m.role === 'superadmin' && m.status === 'active')
  return { id: user.id, email: user.email, displayName: user.displayName, username,
    licenseTier: isSuperadmin ? 'national' : 'city-district-municipality', isSuperadmin, ...coverage[username] }
})

