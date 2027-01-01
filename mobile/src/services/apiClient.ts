import Constants from 'expo-constants'
import { mobilePrototypeAllowed, validateMobileApiUrl } from '../../../shared/mobileSecurity'

const configuredBaseUrl =
    process.env.EXPO_PUBLIC_API_BASE_URL ??
    (Constants.expoConfig?.extra?.apiBaseUrl as string | undefined) ??
    ''

export const apiBaseUrl = configuredBaseUrl.replace(/\/+$/, '')
export const isApiConfigured = Boolean(apiBaseUrl)
export const allowPrototypeAuth = mobilePrototypeAllowed(__DEV__, process.env.EXPO_PUBLIC_ENABLE_PROTOTYPE_AUTH)

interface RequestOptions extends RequestInit {
    token?: string
}

export async function requestJson<T>(path: string, options: RequestOptions = {}): Promise<T> {
    if (!apiBaseUrl) throw new Error('Mobile API base URL is not configured')
    const validatedBaseUrl = validateMobileApiUrl(apiBaseUrl, __DEV__)

    const { token, headers, ...requestOptions } = options
    const response = await fetch(`${validatedBaseUrl}${path.startsWith('/') ? path : `/${path}`}`, {
        ...requestOptions,
        cache: 'no-store',
        headers: {
            Accept: 'application/json',
            ...(requestOptions.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...headers,
        },
    })

    if (!response.ok) {
        const payload = await response.json().catch(() => null) as { error?: string; message?: string } | null
        throw new Error(payload?.message ?? payload?.error ?? `VOTES API returned ${response.status}`)
    }

    if (response.status === 204) return undefined as T
    return response.json() as Promise<T>
}
