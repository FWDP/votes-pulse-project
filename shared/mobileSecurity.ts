import type { MobileSession } from './mobileSessions'

export const mobilePrototypeAllowed = (development: boolean, enabled: string | undefined) => development && enabled === 'true'

export function validateMobileApiUrl(value: string, development: boolean): string {
  let url: URL
  try { url = new URL(value) } catch { throw new Error('Configure a valid mobile API URL.') }
  if ((url.protocol !== 'https:' && !(development && url.protocol === 'http:')) || url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new Error('Mobile API must use HTTPS in release builds and must be an origin without credentials or query parameters.')
  }
  return url.origin
}

export function usableStoredMobileSession(value: unknown, allowPrototype: boolean, now = Date.now()): value is MobileSession {
  if (!value || typeof value !== 'object') return false
  const session = value as Partial<MobileSession>
  if (typeof session.token !== 'string' || session.token.length < 10 || session.token.length > 256 || !session.user?.id || !session.user.tenantId || !session.user.workspaceId) return false
  const expiresAt = typeof session.expiresAt === 'string' ? Date.parse(session.expiresAt) : Number.NaN
  if (!Number.isFinite(expiresAt) || expiresAt <= now) return false
  if (session.mode === 'prototype' || session.token === 'prototype-mobile-session') return allowPrototype && session.mode === 'prototype'
  return session.mode === 'connected' && (session.token.startsWith('mobile-') || (allowPrototype && session.token.startsWith('dev-mobile-')))
}
