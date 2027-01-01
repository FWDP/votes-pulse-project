import assert from 'node:assert/strict'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import GeoJsonMap from '../src/components/location/GeoJsonMap'
import type { BoundaryFeatureCollection } from '../src/types/geography'
import { boundarySentimentColor, resolveBoundarySentiment } from '../src/utils/boundarySentiment'

import { fitGeoJsonPoints, getGeoJsonBounds } from '../src/utils/geojson'
import type { GeoJsonPosition } from '../src/types/geography'

test('calculates bounds without spreading large coordinate arrays', () => {
  const points: GeoJsonPosition[] = Array.from(
    { length: 200_000 },
    (_, index) => [120 + index / 1_000_000, 14 - index / 2_000_000],
  )

  assert.deepEqual(getGeoJsonBounds(points), {
    minLongitude: 120,
    maxLongitude: 120.199999,
    minLatitude: 13.9000005,
    maxLatitude: 14,
  })
})

test('returns null for empty or non-finite coordinate collections', () => {
  assert.equal(getGeoJsonBounds([]), null)
  assert.equal(getGeoJsonBounds([[Number.NaN, Number.NaN]]), null)
})

test('fits separated northern and southern areas into narrow and wide map frames', () => {
  const points: GeoJsonPosition[] = [[120.95, 14.4], [121.15, 14.8], [122.3, 9], [123.7, 11], [121, 20.5], [125.5, 5]]
  for (const [width, height] of [[220, 270], [600, 300], [320, 200]]) {
    const fit = fitGeoJsonPoints(points, width, height)!
    for (const point of points) {
      const [x, y] = fit.project(point)
      assert.ok(x >= 20 - 1e-8 && x <= width - 20 + 1e-8)
      assert.ok(y >= 20 - 1e-8 && y <= height - 20 + 1e-8)
    }
    const [centerX, centerY] = fit.project([(120.95 + 125.5) / 2, 12.75])
    assert.ok(Math.abs(centerX - width / 2) < 1e-8 && Math.abs(centerY - height / 2) < 1e-8)
  }
})

test('a small area gets its own fitted scale without distorted proportions', () => {
  const small: GeoJsonPosition[] = [[120.95, 14.4], [121.15, 14.8]]
  const combined = fitGeoJsonPoints([...small, [123.7, 9]], 300, 250)!
  const focused = fitGeoJsonPoints(small, 300, 250)!
  assert.ok(focused.scale > combined.scale * 10)
  const [left, bottom] = focused.project(small[0])
  const [right, top] = focused.project(small[1])
  assert.ok(Math.abs((right - left) / (bottom - top) - 0.5) < 1e-10)
  assert.equal(fitGeoJsonPoints([], 300, 250), null)
  assert.equal(fitGeoJsonPoints(small, 0, 250), null)
  assert.equal(fitGeoJsonPoints(small, 300, Number.NaN), null)
  assert.deepEqual(fitGeoJsonPoints([[121, 14]], 300, 250)!.project([121, 14]), [150, 125])
})

test('Together fits each selected area in a separate frame and exposes individual focus controls', () => {
  Object.assign(globalThis, { React })
  const data: BoundaryFeatureCollection = { type: 'FeatureCollection', features: [
    { type: 'Feature', properties: { psgc_code: '1300000000', psgc_name: 'NCR' }, geometry: { type: 'Polygon', coordinates: [[[120.95, 14.4], [121.15, 14.4], [121.15, 14.8], [120.95, 14.4]]] } },
    { type: 'Feature', properties: { psgc_code: '1800000000', psgc_name: 'NIR' }, geometry: { type: 'Polygon', coordinates: [[[122.3, 9], [123.7, 9], [123.7, 11], [122.3, 9]]] } },
  ] }
  const html = renderToStaticMarkup(React.createElement(GeoJsonMap, { data }))
  assert.equal((html.match(/<path /g) ?? []).length, 2)
  assert.match(html, /All 2 areas/)
  assert.match(html, /Per area/)
  assert.match(html, /Fit all/)
  assert.match(html, /aria-label="Side-by-side area maps"/)
  assert.match(html, /aria-label="Focus NCR"/)
  assert.match(html, /aria-label="NCR boundary"/)
  assert.match(html, /aria-label="NIR boundary"/)
  assert.match(html, /separate scales/)
  assert.match(html, /data-map-viewport/)
  assert.doesNotMatch(html, /NaN|Infinity/)
  const single = renderToStaticMarkup(React.createElement(GeoJsonMap, { data: { ...data, features: data.features.slice(0, 1) } }))
  assert.equal((single.match(/<path /g) ?? []).length, 1)
  assert.doesNotMatch(single, /Focus map area|Per area/)
})

test('area legends and map fills use each area’s own sentiment, including a selected area', () => {
  Object.assign(globalThis, { React })
  const data: BoundaryFeatureCollection = { type: 'FeatureCollection', features: ['1300000000', '1800000000'].map((code, index) => ({
    type: 'Feature', properties: { psgc_code: code, psgc_name: index ? 'NIR' : 'NCR' },
    geometry: { type: 'Polygon', coordinates: [[[121, 10], [122, 10], [122, 11], [121, 10]]] },
  })) }
  const html = renderToStaticMarkup(React.createElement(GeoJsonMap, { data, selectedKey: '1300000000', metrics: [
    { code: '1300000000', mentions: 100, positive: 20, neutral: 30, negative: 50 },
    { code: '1800000000', mentions: 300, positive: 70, neutral: 10, negative: 20 },
  ] }))
  assert.match(html, /aria-label="Sentiment for NCR"/)
  assert.match(html, /aria-label="Sentiment for NIR"/)
  for (const value of ['20%', '30%', '50%', '70%', '10%', '100 mentions', '300 mentions']) assert.ok(html.includes(value))
  assert.match(html, /fill="#ef4444"/)
  assert.match(html, /fill="#22c55e"/)
  assert.doesNotMatch(html, /fill="#1e293b"/)
})

test('region sentiment weights only its own descendants by mention volume', () => {
  const feature = { type: 'Feature' as const, geometry: null, properties: { psgc_code: '1800000000' } }
  const metric = resolveBoundarySentiment(feature, [
    { code: '1830200000', mentions: 100, positive: 10, neutral: 20, negative: 70 },
    { code: '1806101000', mentions: 300, positive: 90, neutral: 5, negative: 5 },
    { code: '1381300000', mentions: 100000, positive: 1, neutral: 1, negative: 98 },
  ])!
  assert.equal(metric.mentions, 400)
  assert.equal(metric.positive, 70)
  assert.equal(metric.neutral, 8.75)
  assert.equal(metric.negative, 21.25)
  assert.equal(boundarySentimentColor(metric), '#22c55e')
})

test('unknown areas have no invented aggregate sentiment and aliases match exact areas', () => {
  const feature = { type: 'Feature' as const, geometry: null, properties: { psgc_code: '1800000000' } }
  const unrelated = { code: '1300000000', mentions: 100, positive: 20, neutral: 30, negative: 50 }
  assert.equal(resolveBoundarySentiment(feature, [unrelated]), undefined)
  assert.equal(boundarySentimentColor(undefined), '#cbd5e1')
  assert.equal(resolveBoundarySentiment(feature, [{ ...unrelated, aliases: ['1800000000'] }])?.negative, 50)
  assert.equal(resolveBoundarySentiment(feature, [{ ...unrelated, code: '1800000000', positive: Number.NaN }]), undefined)
  assert.equal(resolveBoundarySentiment(feature, [{ ...unrelated, code: '1800000000', mentions: 0 }]), undefined)
  assert.equal(resolveBoundarySentiment({ ...feature, properties: { psgc_code: '1381300000', prov_code: '1300000000' } }, [unrelated]), undefined)
})
