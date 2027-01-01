import assert from 'node:assert/strict'
import test from 'node:test'
import express from 'express'
import geographyRouter from '../src/routes/geography'
import { getNCRDistrictLocalityCodes } from '../../shared/ncrDistricts'

test('completes NCR coverage when PSA returns only Manila subdistricts and Pateros', async () => {
    const originalFetch = globalThis.fetch
    const originalToken = process.env.PSA_PSGC_TOKEN
    process.env.PSA_PSGC_TOKEN = 'test-token'
    globalThis.fetch = async () => new Response(JSON.stringify({
        count: 15, next: null,
        results: [
            ...Array.from({ length: 14 }, (_, index) => ({
                code: `13806${String(index + 1).padStart(2, '0')}000`,
                area_name: `Manila subdistrict ${index + 1}`,
                geographic_level: 'SubMun', reg: 13, prv: 0,
            })),
            { code: '1381701000', area_name: 'Pateros', geographic_level: 'Mun', reg: 13, prv: 0 },
        ],
    }), { status: 200 })
    const app = express()
    app.use('/api/geography', geographyRouter)
    const server = app.listen(0, '127.0.0.1')
    try {
        await new Promise<void>(resolve => server.once('listening', resolve))
        const address = server.address()
        assert.ok(address && typeof address !== 'string')
        const response = await originalFetch(`http://127.0.0.1:${address.port}/api/geography/municipalities?reg=13`)
        assert.equal(response.status, 200)
        const { data } = await response.json() as {
            data: { code: string; geographic_level: string; area_name: string }[]
        }
        assert.equal(data.length, 17)
        assert.equal(new Set(data.map(unit => unit.code)).size, 17)
        assert.equal(data.filter(unit => unit.geographic_level === 'City').length, 16)
        assert.equal(data.find(unit => unit.code === '1381701000')?.area_name, 'Pateros')
        for (const district of ['133900000', '137400000', '137500000', '137600000']) {
            for (const code of getNCRDistrictLocalityCodes(district) ?? []) {
                assert.ok(data.some(unit => unit.code === code), `${district} must include ${code}`)
            }
        }
        // The shared map endpoint must work without contacting token-protected GeoRisk.
        for (const [query, expected] of [
            ['coverageKind=locality&coverageCodes=1380600000,1381300000', 2],
            ['region=1300000000', 17],
            ['region=1300000000&district=133900000', 1],
            ['region=1300000000&district=137400000', 5],
            ['region=1300000000&district=137500000', 4],
            ['region=1300000000&district=137600000', 7],
            ['locality=1381300000', 1],
            ['region=1300000000&district=133900000&locality=1380600000', 1],
        ] as const) {
            const mapResponse: Response = await originalFetch(`http://127.0.0.1:${address.port}/api/geography/boundaries?${query}`)
            assert.equal(mapResponse.status, 200)
            const map = await mapResponse.json()
            assert.equal(map.type, 'FeatureCollection')
            assert.equal(map.features.length, expected)
            assert.ok(map.features.every((feature: { geometry: unknown }) => feature.geometry))
        }
        for (const query of [
            'coverageKind=locality&coverageCodes=1300000000',
            'coverageKind=region&coverageCodes=1381300000',
            'coverageKind=locality&coverageCodes=invalid',
        ]) assert.equal((await originalFetch(`http://127.0.0.1:${address.port}/api/geography/boundaries?${query}`)).status, 400)
    } finally {
        globalThis.fetch = originalFetch
        if (originalToken === undefined) delete process.env.PSA_PSGC_TOKEN
        else process.env.PSA_PSGC_TOKEN = originalToken
        await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    }
})
