import assert from 'node:assert/strict'
import test from 'node:test'
import { getNCRBoundaryData } from '../src/services/ncrBoundaries.service'
import { NCR_STATISTICAL_DISTRICT_LOCALITY_CODES } from '../../shared/ncrDistricts'

import {
    getBoundaryWhereClause,
} from '../src/routes/geography'

test('resolves Manila city coverage through its submunicipality polygons', () => {
    assert.equal(
        getBoundaryWhereClause({
            region: '1300000000',
            district: '133900000',
            locality: '1380600000',
        }),
        "psgc_10d LIKE '13806%'",
    )
})

test('keeps exact boundary matching for ordinary locality features', () => {
    assert.equal(
        getBoundaryWhereClause({
            region: '0400000000',
            locality: '0431200000',
        }),
        "psgc_10d='0431200000'",
    )
})

test('bundled NCR maps cover every city and statistical district with valid polygons', () => {
    const region = '1300000000'
    const all = getNCRBoundaryData({ region })!
    assert.equal(all.features.length, 17)
    for (const feature of all.features) {
        const city = getNCRBoundaryData({ region, locality: feature.id })!
        assert.equal(city.features.length, 1)
        assert.equal(city.features[0].id, feature.id)
        const checkCoordinates = (coordinates: unknown): void => {
            assert.ok(Array.isArray(coordinates) && coordinates.length > 0)
            if (typeof coordinates[0] === 'number') {
                assert.ok(coordinates.every(Number.isFinite))
                assert.ok(coordinates[0] > 120 && coordinates[0] < 122)
                assert.ok(coordinates[1] > 14 && coordinates[1] < 16)
            } else coordinates.forEach(checkCoordinates)
        }
        assert.ok(['Polygon', 'MultiPolygon'].includes(feature.geometry.type))
        checkCoordinates(feature.geometry.coordinates)
    }
    for (const [district, codes] of Object.entries(NCR_STATISTICAL_DISTRICT_LOCALITY_CODES)) {
        assert.deepEqual(
            getNCRBoundaryData({ region, district })!.features.map(feature => feature.id).sort(),
            [...codes].sort(),
        )
    }
    assert.equal(getNCRBoundaryData({ region, district: '133900000', locality: '1381300000' })!.features.length, 0)
    assert.equal(getNCRBoundaryData({ region: '0400000000' }), undefined)
})
