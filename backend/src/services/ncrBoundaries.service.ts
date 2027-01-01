import { readFileSync } from 'node:fs'
import path from 'node:path'
import { getNCRDistrictLocalityCodes } from '../../../shared/ncrDistricts'

interface NCRBoundaryCollection {
    type: 'FeatureCollection'
    metadata: Record<string, unknown>
    features: {
        type: 'Feature'
        id: string
        properties: { psgc_10d: string; [key: string]: unknown }
        geometry: { type: 'Polygon' | 'MultiPolygon'; coordinates: unknown[] }
    }[]
}

let boundaries: NCRBoundaryCollection | undefined

export function getNCRBoundaryData(selection: {
    region?: string
    district?: string
    locality?: string
}): NCRBoundaryCollection | undefined {
    if (selection.region !== '1300000000') return undefined

    boundaries ??= JSON.parse(readFileSync(path.resolve(
        process.cwd(), 'backend/src/data/reference/ncr-locality-boundaries.geojson',
    ), 'utf8')) as NCRBoundaryCollection

    const districtCodes = getNCRDistrictLocalityCodes(selection.district)
    return {
        ...boundaries,
        features: boundaries.features.filter(feature =>
            (!selection.locality || feature.properties.psgc_10d === selection.locality) &&
            (!selection.district || Boolean(districtCodes?.includes(feature.properties.psgc_10d))),
        ),
    }
}
