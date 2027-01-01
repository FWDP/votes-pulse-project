import assert from 'node:assert/strict'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import GeoJsonMap from '../src/components/location/GeoJsonMap'
import type { BoundaryFeatureCollection } from '../src/types/geography'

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
