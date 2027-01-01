import { createHash } from 'node:crypto'

// Raw credentials are returned only at issuance and remain in the client.
export const storedSessionToken = (token: string): string => createHash('sha256').update(token).digest('hex')
