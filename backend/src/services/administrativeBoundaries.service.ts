import { getNCRBoundaryData } from './ncrBoundaries.service'
import { applyVisayasRegionBoundaries, getNIRBoundaryData, getVisayasRegionFeatures } from './visayasBoundaries.service'

type SnapshotFeature = {
  type: 'Feature'
  geometry: unknown
  properties: Record<string, unknown> & { psgc_code?: string; psgc_10d?: string }
}
type SnapshotCollection = { type: 'FeatureCollection'; features: SnapshotFeature[] }
const release = 'https://github.com/bendlikeabamboo/barangay-boundaries-repository/releases/download/v2026.4.13.0'
const snapshots = new Map<string, Promise<SnapshotCollection>>()

function getSnapshot(name: string): Promise<SnapshotCollection> {
  let pending = snapshots.get(name)
  if (!pending) {
    pending = (async () => {
      const response = await fetch(`${release}/${name}.geojson`, { signal: AbortSignal.timeout(20_000) })
      if (!response.ok) throw new Error(`Public boundary snapshot returned ${response.status}`)
      const data = await response.json() as SnapshotCollection
      if (data.type !== 'FeatureCollection' || !Array.isArray(data.features)) throw new Error('Invalid boundary snapshot')
      const features = name === 'regions' ? applyVisayasRegionBoundaries(data.features) : data.features
      return { ...data, features: features.map(feature => ({ ...feature, properties: {
        ...feature.properties, psgc_10d: feature.properties.psgc_code,
        city_name: feature.properties.city_name ?? feature.properties.psgc_name,
        reg_name: feature.properties.reg_name ?? feature.properties.region,
      } })) }
    })().catch(error => { snapshots.delete(name); throw error })
    snapshots.set(name, pending)
  }
  return pending
}

export async function getCombinedAdministrativeBoundaries(kind: 'region' | 'locality', codes: string[]) {
  const selected = new Set(codes)
  const features: SnapshotFeature[] = []
  if (kind === 'region') {
    const bundled = getVisayasRegionFeatures().filter(feature => selected.has(feature.properties.psgc_code))
    features.push(...bundled)
    const remaining = new Set(codes.filter(code => !bundled.some(feature => feature.id === code)))
    if (remaining.size) {
      const snapshot = await getSnapshot('regions')
      features.push(...snapshot.features.filter(feature => remaining.has(feature.properties.psgc_code ?? '')))
    }
  } else {
    for (const code of codes.filter(code => code.startsWith('13'))) {
      const ncr = getNCRBoundaryData({ region: '1300000000', locality: code })!
      features.push(...ncr.features)
    }
    for (const code of codes.filter(code => code.startsWith('18'))) {
      features.push(...getNIRBoundaryData({ region: '1800000000', locality: code })!.features)
    }
    if (codes.some(code => !code.startsWith('13') && !code.startsWith('18'))) {
      const collections = await Promise.all(['municipalities', 'highly_urbanized_cities', 'component_cities', 'independent_component_cities'].map(getSnapshot))
      features.push(...collections.flatMap(data => data.features).filter(feature => !/^(13|18)/.test(String(feature.properties.psgc_code)) && selected.has(feature.properties.psgc_code ?? '')))
    }
  }
  const byCode = new Map(features.map(feature => [feature.properties.psgc_10d ?? feature.properties.psgc_code, feature]))
  if (byCode.size !== selected.size || [...byCode.values()].some(feature => !feature.geometry)) {
    throw new Error('Boundary snapshot does not cover every selected area')
  }
  return { type: 'FeatureCollection' as const, features: [...byCode.values()] }
}
