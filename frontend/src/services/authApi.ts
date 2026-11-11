import type { WebSession } from '../../../shared/webAuth'
import { getApiUrl } from '../utils/getApiUrl'

const requestSession = async (options: RequestInit): Promise<WebSession> => {
  const response = await fetch(getApiUrl('/api/auth/session'), {
    ...options,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...options.headers },
    cache: 'no-store',
  })
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: string } | null
    throw new Error(body?.error ?? 'Unable to sign in. Please try again.')
  }
  return response.json() as Promise<WebSession>
}

export const createWebSession = (username: string, password: string) => requestSession({
  method: 'POST',
  body: JSON.stringify({ username, password }),
})

export const getWebSession = (token: string, signal?: AbortSignal) => requestSession({
  method: 'GET',
  headers: { Authorization: `Bearer ${token}` },
  signal,
})

export const revokeWebSession = async (token: string) => {
  const response = await fetch(getApiUrl('/api/auth/session'), {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
    cache: 'no-store',
  })
  if (!response.ok && response.status !== 401) throw new Error('Unable to revoke the session. Please retry sign-out.')
}
