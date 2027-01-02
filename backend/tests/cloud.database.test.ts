import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import { Pool } from 'pg'
import express from 'express'

const url=process.env.CLOUD_TEST_DATABASE_URL
// This suite creates Supabase-like roles: use a disposable database cluster only.
test('Supabase permission migration blocks browser roles and serverless limits survive separate handlers', {skip:!url && 'Set CLOUD_TEST_DATABASE_URL to a disposable PostgreSQL cluster.'}, async()=>{
  const pool=new Pool({connectionString:url})
  let server:ReturnType<ReturnType<typeof express>['listen']>|undefined
  let closeDb:(()=>Promise<void>)|undefined
  try {
    await pool.query('CREATE ROLE anon; CREATE ROLE authenticated')
    for(const file of ['001_init.sql','002_add_password.sql','013_web_auth.sql','014_client_onboarding.sql','015_client_multi_coverage.sql','016_client_invitations.sql','017_session_token_storage.sql','018_cloud_storage.sql']) {
      await pool.query(await readFile(new URL('../db/migrations/'+file,import.meta.url),'utf8'))
    }
    await pool.query('GRANT SELECT ON ALL TABLES IN SCHEMA public TO anon,authenticated')
    await pool.query('ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO anon,authenticated')
    await pool.query(await readFile(new URL('../db/migrations/019_supabase_private_api.sql',import.meta.url),'utf8'))
    await pool.query('CREATE TABLE public.future_private_table(id integer)')
    const permissions=await pool.query("SELECT has_table_privilege('anon','public.users','SELECT') a, has_table_privilege('authenticated','public.sessions','SELECT') b, has_table_privilege('anon','public.future_private_table','SELECT') c")
    assert.deepEqual(permissions.rows[0],{a:false,b:false,c:false})
    process.env.DATABASE_URL=url!;process.env.VERCEL='1'
    const {createRateLimiter}=await import('../src/middleware/security')
    closeDb=(await import('../src/db')).close
    const app=express()
    app.get('/first',createRateLimiter(2,60000,100,'shared-test'),(_req,res)=>res.sendStatus(204))
    app.get('/second',createRateLimiter(2,60000,100,'shared-test'),(_req,res)=>res.sendStatus(204))
    server=app.listen(0,'127.0.0.1')
    await new Promise<void>(resolve=>server!.once('listening',resolve))
    const address=server.address();assert.ok(address && typeof address!=='string')
    const base=`http://127.0.0.1:${address.port}`
    assert.equal((await fetch(base+'/first')).status,204)
    assert.equal((await fetch(base+'/second')).status,204)
    const blocked=await fetch(base+'/first');assert.equal(blocked.status,429)
    assert.ok(Number(blocked.headers.get('retry-after'))>0)
    await pool.query("UPDATE api_rate_limits SET reset_at=now()-interval '1 second'")
    assert.equal((await fetch(base+'/second')).status,204)
  } finally {
    if(server) await new Promise<void>(resolve=>server!.close(()=>resolve()))
    if(closeDb) await closeDb()
    await pool.end()
  }
})
