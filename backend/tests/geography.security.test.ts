import assert from 'node:assert/strict'
import test from 'node:test'
import express from 'express'
import geographyRouter from '../src/routes/geography'

test('public geography responses redact provider credentials and bound pagination work', async () => {
  const originalFetch = globalThis.fetch
  const previousToken = process.env.PSA_PSGC_TOKEN
  process.env.PSA_PSGC_TOKEN = 'fixture-provider-secret-never-return'
  let upstreamCalls = 0
  globalThis.fetch = async input => {
    upstreamCalls++
    const url = new URL(String(input))
    const region = url.pathname.endsWith('/regions')
    const province = url.pathname.endsWith('/provinces')
    const next = new URL(url); next.searchParams.set('page', String(Number(url.searchParams.get('page') || 1) + 1))
    const previous = new URL(url); previous.searchParams.set('page', '1')
    return Response.json({ count: 1_000_000, next: next.toString(), previous: previous.toString(), results: [{
      code: region ? '1800000000' : province ? '1804500000' : '1830200000',
      area_name: region ? 'Negros Island Region (NIR)' : province ? 'Negros Occidental' : 'City of Bacolod',
      geographic_level: region ? 'Reg' : province ? 'Prov' : 'City', reg: 18, prv: province ? 45 : 0,
    }] })
  }
  const app = express(); app.use('/api/geography', geographyRouter)
  const server = app.listen(0, '127.0.0.1')
  await new Promise<void>(resolve => server.once('listening', resolve))
  const address = server.address(); assert.ok(address && typeof address !== 'string')
  const base = `http://127.0.0.1:${address.port}/api/geography/`
  try {
    for (const path of ['regions?page_size=1', 'provinces?reg=18&page_size=1']) {
      const response = await originalFetch(base + path)
      assert.equal(response.status, 200)
      const payload = await response.json()
      assert.ok(!JSON.stringify(payload).includes(process.env.PSA_PSGC_TOKEN!))
      assert.ok(!JSON.stringify(payload).includes('classification.psa.gov.ph'))
      assert.match(payload.next, /^\/api\/geography\//)
      assert.equal(new URL(payload.next, base).searchParams.get('page'), '2')
    }
    const before = upstreamCalls
    for (const path of ['regions?page_size=999999', 'regions?page=-1', 'provinces?reg=18&page=1&page=2', 'municipalities?reg=' + '1'.repeat(100)]) {
      assert.equal((await originalFetch(base + path)).status, 400, path)
    }
    assert.equal(upstreamCalls, before)
    const localities = await originalFetch(base + 'municipalities?reg=18')
    assert.equal(localities.status, 200)
    assert.equal((await localities.json()).data.length, 63)
    assert.ok(upstreamCalls - before <= 10, 'a provider repeating next links cannot create unbounded requests')
  } finally {
    globalThis.fetch = originalFetch
    if (previousToken === undefined) delete process.env.PSA_PSGC_TOKEN; else process.env.PSA_PSGC_TOKEN = previousToken
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  }
})
