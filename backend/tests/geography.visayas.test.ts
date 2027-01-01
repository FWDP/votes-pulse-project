import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import express from 'express'
import polygonClipping from 'polygon-clipping'
import geographyRouter from '../src/routes/geography'
import { getNIRBoundaryData, getVisayasRegionFeatures } from '../src/services/visayasBoundaries.service'

test('NIR uses all current localities, including Bacolod, and has no overlap with Western or Central Visayas', () => {
  const canonical = JSON.parse(readFileSync('backend/src/data/reference/psgc-localities-2025.json', 'utf8')).data as { code: string; type: string; parentCode: string }[]
  const localities = canonical.filter(unit => unit.code.startsWith('18') && !['region', 'province'].includes(unit.type))
  assert.equal(localities.length, 63)
  for (const unit of localities) {
    const selected = getNIRBoundaryData({ region: '1800000000', locality: unit.code })!
    assert.equal(selected.features.length, 1)
    assert.equal(selected.features[0].id, unit.code)
    assert.equal(selected.features[0].properties.reg_code, '1800000000')
    if (unit.parentCode !== '1800000000') assert.equal(selected.features[0].properties.prov_code, unit.parentCode)
  }
  for (const [province, expected] of [['1804500000', 31], ['1804600000', 25], ['1806100000', 6]] as const) {
    assert.equal(getNIRBoundaryData({ region: '1800000000', province })!.features.length, expected)
  }
  assert.equal(getNIRBoundaryData({ region: '1800000000', province: '1804500000', locality: '1830200000' })!.features.length, 0)
  const regions = getVisayasRegionFeatures()
  const nir = regions.find(feature => feature.id === '1800000000')!
  assert.equal(getNIRBoundaryData({ region: '1800000000' })!.features.length, 1)
  for (const feature of regions.filter(feature => feature !== nir)) {
    const overlap = polygonClipping.intersection(feature.geometry.coordinates as polygonClipping.MultiPolygon, nir.geometry.coordinates as polygonClipping.MultiPolygon)
    // Boolean operations can leave submillimetre floating-point slivers on shared edges.
    const ringArea = (ring: polygonClipping.Ring) => {
      const [x, y] = ring[0]
      return Math.abs(ring.slice(1).reduce((sum, point, index) => sum +
        (ring[index][0] - x) * (point[1] - y) - (point[0] - x) * (ring[index][1] - y), 0)) / 2
    }
    assert.ok(overlap.reduce((sum, polygon) => sum + ringArea(polygon[0]), 0) < 1e-12)
  }
  const bacolod = getNIRBoundaryData({ region: '1800000000', locality: '1830200000' })!.features[0]
  assert.ok(polygonClipping.intersection(nir.geometry.coordinates as polygonClipping.MultiPolygon, bacolod.geometry.coordinates as polygonClipping.Polygon).length > 0)
  for (const feature of [...regions, ...localities.map(unit => getNIRBoundaryData({ region: '1800000000', locality: unit.code })!.features[0])]) {
    const visit = (coordinates: unknown): void => {
      assert.ok(Array.isArray(coordinates) && coordinates.length > 0)
      if (typeof coordinates[0] === 'number') {
        assert.ok(coordinates.every(Number.isFinite))
        assert.ok(coordinates[0] > 121 && coordinates[0] < 125)
        assert.ok(coordinates[1] > 8 && coordinates[1] < 13)
      } else coordinates.forEach(visit)
    }
    visit(feature.geometry.coordinates)
  }
})

test('shared map API serves corrected Visayas selections offline and adds NIR to historical national snapshots', async () => {
  const originalFetch = globalThis.fetch
  const app = express(); app.use('/api/geography', geographyRouter)
  const server = app.listen(0, '127.0.0.1')
  await new Promise<void>(resolve => server.once('listening', resolve))
  const address = server.address(); assert.ok(address && typeof address !== 'string')
  const base = `http://127.0.0.1:${address.port}/api/geography/boundaries`
  try {
    globalThis.fetch = async () => { throw new Error('Upstream boundary services unavailable') }
    for (const [query, expected] of [
      ['region=1800000000', 1], ['region=0600000000', 1], ['region=0700000000', 1],
      ['region=1800000000&province=1804500000', 31],
      ['region=1800000000&province=1804600000', 25],
      ['region=1800000000&province=1806100000', 6],
      ['locality=1830200000', 1], ['locality=1806101000', 1],
      ['coverageKind=region&coverageCodes=0600000000,0700000000,1800000000', 3],
      ['coverageKind=locality&coverageCodes=1830200000,1806101000,1381300000', 3],
    ] as const) {
      const response = await originalFetch(`${base}?${query}`)
      assert.equal(response.status, 200, query)
      const data = await response.json()
      assert.equal(data.features.length, expected, query)
      assert.ok(data.features.every((feature: { geometry: unknown }) => feature.geometry))
    }
    const regions = JSON.parse(readFileSync('backend/src/data/reference/psgc-localities-2025.json', 'utf8')).data
      .filter((unit: { type: string; code: string }) => unit.type === 'region' && unit.code !== '1800000000')
    globalThis.fetch = async () => Response.json({ type: 'FeatureCollection', features: regions.map((unit: { code: string }) => ({
      type: 'Feature', properties: { psgc_code: unit.code }, geometry: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] },
    })) })
    const response = await originalFetch(base)
    assert.equal(response.status, 200)
    const data = await response.json()
    assert.equal(data.features.length, 18)
    assert.equal(new Set(data.features.map((feature: { properties: { psgc_code: string } }) => feature.properties.psgc_code)).size, 18)
    for (const feature of getVisayasRegionFeatures()) {
      assert.deepEqual(data.features.find((candidate: { properties: { psgc_code: string } }) => candidate.properties.psgc_code === feature.id), feature)
    }
  } finally {
    globalThis.fetch = originalFetch
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  }
})
