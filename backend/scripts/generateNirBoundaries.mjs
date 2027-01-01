// Usage: node backend/scripts/generateNirBoundaries.mjs <snapshot-directory>
// The directory must contain the six GeoJSON files from the pinned release.
import { readFileSync, writeFileSync, copyFileSync } from 'node:fs'
import path from 'node:path'
import polygonClipping from 'polygon-clipping'

const directory = process.argv[2]
if (!directory) throw new Error('Provide the directory containing the source GeoJSON snapshots.')
const reference = 'backend/src/data/reference'
const release = 'https://github.com/bendlikeabamboo/barangay-boundaries-repository/releases/download/v2026.4.13.0'
const names = ['regions', 'provinces', 'municipalities', 'highly_urbanized_cities', 'component_cities', 'independent_component_cities']
const snapshots = Object.fromEntries(names.map(name => [name, JSON.parse(readFileSync(path.join(directory, `${name}.geojson`), 'utf8'))]))
const canonical = JSON.parse(readFileSync(`${reference}/psgc-localities-2025.json`, 'utf8')).data
const nirCode = '1800000000'
const nirName = canonical.find(unit => unit.code === nirCode).name
const provinceCodes = new Set(['1804500000', '1804600000', '1806100000'])
const localities = canonical.filter(unit => unit.code.startsWith('18') && !['region', 'province'].includes(unit.type))
const byCode = new Map()
for (const name of names.slice(2)) {
  for (const feature of snapshots[name].features) {
    const old = feature.properties.psgc_code
    if (!/^(06045|07046|07061)/.test(old) && old !== '0630200000') continue
    const code = `18${old.slice(2)}`
    const unit = localities.find(unit => unit.code === code)
    if (!unit) throw new Error(`No current PSGC match for ${old}`)
    if (byCode.has(code) && JSON.stringify(byCode.get(code).geometry) !== JSON.stringify(feature.geometry)) throw new Error(`Conflicting geometry for ${code}`)
    const province = canonical.find(parent => parent.code === unit.parentCode && parent.type === 'province')
    byCode.set(code, {
      type: 'Feature', id: code, geometry: feature.geometry,
      properties: {
        psgc_code: code, psgc_10d: code, psgc_name: unit.name, city_code: code, city_name: unit.name,
        reg_code: nirCode, reg_name: nirName, prov_code: province?.code ?? null, prov_name: province?.name ?? null,
        geographic_level: unit.type === 'city' ? 'City' : 'Mun', source_psgc_code: old,
      },
    })
  }
}
if (byCode.size !== localities.length || localities.some(unit => !byCode.has(unit.code))) throw new Error('Incomplete NIR locality coverage')
const polygons = feature => feature.geometry.type === 'Polygon' ? [feature.geometry.coordinates] : feature.geometry.coordinates
const provincial = snapshots.provinces.features.filter(feature => provinceCodes.has(`18${feature.properties.psgc_code.slice(2)}`))
if (provincial.length !== 3) throw new Error('Expected all three NIR province geometries')
const nirGeometry = polygonClipping.union(...provincial.map(polygons), polygons(byCode.get('1830200000')))
const regionFeature = (code, coordinates) => {
  const name = canonical.find(unit => unit.code === code).name
  return { type: 'Feature', id: code, properties: { psgc_code: code, psgc_10d: code, psgc_name: name, reg_code: code, reg_name: name, geographic_level: 'Reg' }, geometry: { type: 'MultiPolygon', coordinates } }
}
const regions = ['0600000000', '0700000000'].map(code => {
  const original = snapshots.regions.features.find(feature => feature.properties.psgc_code === code)
  return regionFeature(code, polygonClipping.difference(polygons(original), nirGeometry))
})
regions.push(regionFeature(nirCode, nirGeometry))
const metadata = {
  source: 'bendlikeabamboo/barangay-boundaries-repository', release: 'v2026.4.13.0',
  sourceUrls: names.map(name => `${release}/${name}.geojson`),
  coordinateReferenceSystem: 'EPSG:4326', geometryVersion: '2023-11-06', psgcReference: 'PSA Q2 2025', license: 'MIT',
  compositionReference: 'https://psa.gov.ph/classification/psgc/provinces/1800000000',
  note: 'Historical PSA/NAMRIA-derived geometry regrouped to NIR composition. NIR unions its three provinces and Bacolod; Western and Central Visayas subtract that geometry. Does not certify later boundary changes.',
}
writeFileSync(`${reference}/nir-locality-boundaries.geojson`, JSON.stringify({ type: 'FeatureCollection', metadata, features: [...byCode.values()].sort((a, b) => a.id.localeCompare(b.id)) }) + '\n')
writeFileSync(`${reference}/visayas-region-boundaries.geojson`, JSON.stringify({ type: 'FeatureCollection', metadata, features: regions }) + '\n')
copyFileSync(`${reference}/ncr-locality-boundaries.LICENSE`, `${reference}/nir-boundaries.LICENSE`)
console.log(`Generated ${byCode.size} NIR localities and ${regions.length} regional boundaries.`)
