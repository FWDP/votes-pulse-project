import type { GeoJsonPosition } from '../types/geography'

export interface GeoJsonBounds {
  minLongitude: number
  maxLongitude: number
  minLatitude: number
  maxLatitude: number
}

export const getGeoJsonBounds = (
  points: GeoJsonPosition[],
): GeoJsonBounds | null => {
  if (points.length === 0) return null

  let minLongitude = Infinity
  let maxLongitude = -Infinity
  let minLatitude = Infinity
  let maxLatitude = -Infinity

  for (const [longitude, latitude] of points) {
    if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) continue
    minLongitude = Math.min(minLongitude, longitude)
    maxLongitude = Math.max(maxLongitude, longitude)
    minLatitude = Math.min(minLatitude, latitude)
    maxLatitude = Math.max(maxLatitude, latitude)
  }

  if (!Number.isFinite(minLongitude) || !Number.isFinite(minLatitude)) {
    return null
  }

  return {
    minLongitude,
    maxLongitude,
    minLatitude,
    maxLatitude,
  }
}

/** Fit every finite coordinate into the actual viewport, preserving aspect ratio. */
export function fitGeoJsonPoints(points: GeoJsonPosition[], width: number, height: number, padding = 20) {
  const bounds = getGeoJsonBounds(points)
  if (!bounds || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null
  const inset = Math.max(0, Math.min(padding, width / 4, height / 4))
  const longitudeRange = Math.max(bounds.maxLongitude - bounds.minLongitude, 1e-9)
  const latitudeRange = Math.max(bounds.maxLatitude - bounds.minLatitude, 1e-9)
  const scale = Math.min((width - inset * 2) / longitudeRange, (height - inset * 2) / latitudeRange)
  const longitudeCenter = (bounds.minLongitude + bounds.maxLongitude) / 2
  const latitudeCenter = (bounds.minLatitude + bounds.maxLatitude) / 2
  return {
    scale,
    project: ([longitude, latitude]: GeoJsonPosition): GeoJsonPosition => [
      width / 2 + (longitude - longitudeCenter) * scale,
      height / 2 - (latitude - latitudeCenter) * scale,
    ],
  }
}
