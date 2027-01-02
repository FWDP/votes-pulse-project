import path from 'node:path'
import { Pool } from 'pg'
import { config as loadEnv } from 'dotenv'

// Only an absent DATABASE_URL opts into dotenv discovery; an explicit empty
// value disables DB mode (including in isolated HTTP tests).
if (process.env.DATABASE_URL === undefined) {
  const envPath = path.resolve(process.cwd(), 'backend', '.env')
  // ignore missing file
  loadEnv({ path: envPath })
}

const connectionString = process.env.DATABASE_URL
export const dbEnabled = Boolean(connectionString)
let pool: Pool | undefined
if (dbEnabled) {
  pool = new Pool({ connectionString, max: process.env.VERCEL ? 3 : 10, connectionTimeoutMillis: 5000, idleTimeoutMillis: 30_000, statement_timeout: 15_000 })
}

export const query = async (text: string, params?: any[], client?: any) => {
  if (client) return client.query(text, params)
  if (!pool) throw new Error('Database not configured. Set DATABASE_URL to enable DB-backed mode.')
  return pool.query(text, params)
}

export const runTenantOperation = async <T>(tenantId: string, fn: (client: any) => Promise<T>) => {
  if (!pool) throw new Error('Database not configured. Set DATABASE_URL to enable DB-backed mode.')
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query("SELECT set_config('app.current_tenant_id', $1, true)", [tenantId])
    const result = await fn(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

export const runDatabaseTransaction = async <T>(fn: (client: any) => Promise<T>) => {
  if (!pool) throw new Error('Database not configured. Set DATABASE_URL to enable DB-backed mode.')
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const result = await fn(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

export const close = async () => {
  if (pool) await pool.end()
}
