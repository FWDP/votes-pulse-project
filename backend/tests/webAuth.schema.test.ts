import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

test('username migration is transactional, case-insensitive unique, fails ambiguous backfills, and is registered', async () => {
  // Structural guard only: migrations are deliberately not executed by this suite.
  const sql = await readFile(new URL('../db/migrations/013_web_auth.sql', import.meta.url), 'utf8')
  assert.match(sql, /BEGIN;/)
  assert.match(sql, /COMMIT;/)
  assert.match(sql, /split_part\(email,\s*'@',\s*1\)/)
  assert.match(sql, /CREATE UNIQUE INDEX[^;]+lower\(username\)/s)
  assert.match(sql, /ALTER COLUMN username SET NOT NULL/)
  assert.match(sql, /user-cavite-local[^;]+cavite@example\.test/s)
  assert.match(sql, /user-superadmin-local[^;]+superadmin@example\.test/s)
  assert.match(sql, /1380900000/)
  assert.match(sql, /0402100000/)
  assert.match(sql, /0431200000/)
  assert.match(sql, /0301411000/)
  assert.match(sql, /1381300000/)
  assert.doesNotMatch(sql, /password_hash\s*=/)
  assert.doesNotMatch(sql, /random|row_number|ON CONFLICT|md5/i)
  const runner = await readFile(new URL('../db/runMigrations.ts', import.meta.url), 'utf8')
  assert.match(runner, /013_web_auth\.sql/)
  const seed = await readFile(new URL('../db/seed.ts', import.meta.url), 'utf8')
  assert.match(seed, /INSERT INTO users \([^)]*username/)
  assert.match(seed, /username = EXCLUDED.username/)
})

test('explicit empty DATABASE_URL disables dotenv database discovery', async () => {
  const db = await readFile(new URL('../src/db.ts', import.meta.url), 'utf8')
  assert.match(db, /if \(process\.env\.DATABASE_URL === undefined\)/)
})
