import AsyncStorage from '@react-native-async-storage/async-storage'
import * as SecureStore from 'expo-secure-store'
import { Platform } from 'react-native'
import type { MobileSession } from '@/types/session'
import { mobilePrototypeAllowed, usableStoredMobileSession } from '../../../shared/mobileSecurity'

const SESSION_KEY = 'votes.mobile.session.v1'

export async function loadStoredSession(): Promise<MobileSession | null> {
    try {
        const value = Platform.OS === 'web'
            ? window.sessionStorage.getItem(SESSION_KEY)
            : await SecureStore.getItemAsync(SESSION_KEY)
        if (Platform.OS === 'web') await AsyncStorage.removeItem(SESSION_KEY)
        if (!value) return null

        const session: unknown = JSON.parse(value)
        if (!usableStoredMobileSession(session, mobilePrototypeAllowed(__DEV__, process.env.EXPO_PUBLIC_ENABLE_PROTOTYPE_AUTH))) {
            await clearStoredSession()
            return null
        }
        return session
    } catch {
        await clearStoredSession().catch(() => undefined)
        return null
    }
}

export const storeSession = async (session: MobileSession) => {
    if (Platform.OS !== 'web') return SecureStore.setItemAsync(SESSION_KEY, JSON.stringify(session))
    await AsyncStorage.removeItem(SESSION_KEY)
    window.sessionStorage.setItem(SESSION_KEY, JSON.stringify(session))
}

export const clearStoredSession = async () => {
    if (Platform.OS !== 'web') return SecureStore.deleteItemAsync(SESSION_KEY)
    try { window.sessionStorage.removeItem(SESSION_KEY) } finally { await AsyncStorage.removeItem(SESSION_KEY) }
}
