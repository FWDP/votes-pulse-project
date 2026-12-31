import assert from 'node:assert/strict'
import test from 'node:test'
import express from 'express'
import geographyRouter from '../src/routes/geography'

test('PSA failure preserves regions and dependent geography selectors', async () => {
    const originalFetch = globalThis.fetch
    const originalToken = process.env.PSA_PSGC_TOKEN
    const originalAlias = process.env.PSA_PSGC_API_TOKEN
    process.env.PSA_PSGC_TOKEN = 'test-token'
    let upstreamRequests = 0
    globalThis.fetch = async () => {
        upstreamRequests += 1
        throw new TypeError('Simulated PSA outage')
    }
    const app = express()
    app.use('/api/geography', geographyRouter)
    const server = app.listen(0, '127.0.0.1')
    try {
        await new Promise<void>(resolve => server.once('listening', resolve))
        const address = server.address()
        assert.ok(address && typeof address !== 'string')
        const get = async (route: string) => {
            const response = await originalFetch(`http://127.0.0.1:${address.port}/api/geography/${route}`)
            assert.equal(response.status, 200)
            return (await response.json()).data as { code: string; reg: number; prv: number }[]
        }
        const regions = await get('regions')
        assert.ok(regions.length >= 17)
        assert.ok(regions.some(unit => unit.code === '1300000000'))
        assert.ok(regions.every(unit => /^\d{10}$/.test(unit.code)))

        const provinces = await get('provinces?reg=4')
        assert.ok(provinces.some(unit => unit.code === '0402100000'))
        assert.ok(provinces.every(unit => unit.reg === 4))
        const cavite = provinces.find(unit => unit.code === '0402100000')!
        const localities = await get(`municipalities?reg=4&prv=${cavite.prv}`)
        assert.ok(localities.length > 0)
        assert.ok(localities.every(unit => unit.prv === cavite.prv))

        const allLocalities = await get('municipalities?reg=4')
        assert.equal(allLocalities.find(unit => unit.code === '0431200000')?.prv, 0)
        const ncrLocalities = await get('municipalities?reg=13')
        assert.equal(ncrLocalities.length, 17)
        assert.equal(upstreamRequests, 1, 'retry cooldown avoids repeated failed upstream calls')
    } finally {
        globalThis.fetch = originalFetch
        if (originalToken === undefined) delete process.env.PSA_PSGC_TOKEN
        else process.env.PSA_PSGC_TOKEN = originalToken
        if (originalAlias === undefined) delete process.env.PSA_PSGC_API_TOKEN
        else process.env.PSA_PSGC_API_TOKEN = originalAlias
        await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    }
})
