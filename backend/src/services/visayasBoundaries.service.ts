import { readFileSync } from 'node:fs'
import path from 'node:path'

type BoundaryFeature = {
  type: 'Feature'
  id: string
  properties: Record<string, unknown> & { psgc_code: string; psgc_10d: string }
  geometry: { type: 'Polygon' | 'MultiPolygon'; coordinates: number[][][] | number[][][][] }
}
type BoundaryCollection = { type: 'FeatureCollection'; metadata: Record<string, unknown>; features: BoundaryFeature[] }
const collections = new Map<string, BoundaryCollection>()

function readBoundaries(name: string): BoundaryCollection {
  let data = collections.get(name)
  if (!data) {
    data = JSON.parse(readFileSync(path.resolve(process.cwd(), `backend/src/data/reference/${name}.geojson`), 'utf8')) as BoundaryCollection
    collections.set(name, data)
  }
  return data
}

export function getVisayasRegionFeatures(): BoundaryFeature[] {
  return readBoundaries('visayas-region-boundaries').features
}

// Replace both old Visayas outlines as well as adding NIR to national maps.
export function applyVisayasRegionBoundaries<T>(features: T[]): (T | BoundaryFeature)[] {
  const replacement = getVisayasRegionFeatures()
  const codes = new Set(replacement.map(feature => feature.properties.psgc_code))
  return [
    ...features.filter(feature => !codes.has(String((feature as { properties?: { psgc_code?: string; psgc_10d?: string } }).properties?.psgc_code
      ?? (feature as { properties?: { psgc_10d?: string } }).properties?.psgc_10d))),
    ...replacement,
  ]
}

export function getNIRBoundaryData(selection: { region?: string; province?: string; locality?: string }): BoundaryCollection | undefined {
  if (selection.region !== '1800000000') return undefined
  if (!selection.province && !selection.locality) {
    const regions = readBoundaries('visayas-region-boundaries')
    return { ...regions, features: regions.features.filter(feature => feature.id === '1800000000') }
  }
  const localities = readBoundaries('nir-locality-boundaries')
  return {
    ...localities,
    features: localities.features.filter(feature =>
      (!selection.locality || feature.id === selection.locality) &&
      (!selection.province || feature.properties.prov_code === selection.province)),
  }
}
