import type { ClientCoverageInput, ClientCoverageOptions, ClientOnboardingInput, ClientSummary, InvitationDelivery } from '../../../shared/clients'
import { getApiUrl } from '../utils/getApiUrl'

async function request<T>(token: string, path = '', options: RequestInit = {}): Promise<T> {
  const response = await fetch(getApiUrl(`/api/admin/clients${path}`), {
    ...options, cache: 'no-store',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
  })
  const body = await response.json().catch(() => null)
  if (!response.ok) throw new Error(body?.error ?? 'Unable to complete client onboarding.')
  return body as T
}
export const getClientOptions = (token: string, signal?: AbortSignal) => request<ClientCoverageOptions>(token, '/options', { signal })
export const getClients = (token: string, signal?: AbortSignal) => request<{ data: ClientSummary[] }>(token, '', { signal })
export const onboardClient = (token: string, input: ClientOnboardingInput) => request<ClientSummary>(token, '', { method: 'POST', body: JSON.stringify(input) })
export const resendInvitation = (token: string, clientId: string) => request<InvitationDelivery>(token, `/${encodeURIComponent(clientId)}/invitation`, { method: 'POST' })
export const updateClientCoverage = (token: string, clientId: string, input: ClientCoverageInput) => request<ClientSummary>(token, `/${encodeURIComponent(clientId)}/coverage`, { method: 'PATCH', body: JSON.stringify(input) })
export const updateClientStatus = (token: string, clientId: string, status: 'active' | 'inactive') => request<ClientSummary>(token, `/${encodeURIComponent(clientId)}/status`, { method: 'PATCH', body: JSON.stringify({ status }) })
