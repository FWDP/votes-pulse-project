import { getApiUrl } from '../utils/getApiUrl'
import type { InvitationDetails } from '../../../shared/clients'

async function invitationRequest<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(getApiUrl(`/api/auth/invitations/${path}`), {
    method: 'POST', cache: 'no-store', signal,
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
  })
  const result = await response.json().catch(() => null)
  if (!response.ok) throw new Error(result?.error ?? 'Unable to process this invitation.')
  return result as T
}

export const inspectInvitation = (token: string, signal?: AbortSignal) => invitationRequest<InvitationDetails>('inspect', { token }, signal)
export const acceptInvitation = (token: string, password: string) => invitationRequest<{ username: string }>('accept', { token, password })
