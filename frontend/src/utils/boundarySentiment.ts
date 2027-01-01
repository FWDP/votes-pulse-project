import type { BoundaryFeature } from '../types/geography'
import type { LocationSentimentMetric } from '../types/sentiment'

const usable = (metric: LocationSentimentMetric) => Number.isFinite(metric.mentions) && metric.mentions > 0
  && [metric.positive, metric.neutral, metric.negative].every(value => Number.isFinite(value) && value >= 0 && value <= 100)
  && metric.positive + metric.neutral + metric.negative > 0

export function resolveBoundarySentiment(feature: BoundaryFeature, metrics: LocationSentimentMetric[]): LocationSentimentMetric | undefined {
  const properties = feature.properties
  const codes = [properties.legislativeDistrictId, properties.psgc_10d, properties.psgc_code, properties.city_code].filter(Boolean)
  const valid = metrics.filter(usable)
  const direct = valid.find(metric => codes.includes(metric.code) || metric.aliases?.some(alias => codes.includes(alias)))
  if (direct) return direct

  const code = codes.find(code => /^\d{10}$/.test(code!))
  const level = properties.geographic_level?.toLowerCase()
  const prefix = code && /^\d{2}00000000$/.test(code) ? code.slice(0, 2)
    : code && ['prov', 'province'].includes(level ?? '') ? code.slice(0, 5)
      : code === '1380600000' ? '13806' : undefined
  const members = properties.localityCodes
  const children = valid.filter(metric => members?.length ? members.includes(metric.code) : prefix ? metric.code.startsWith(prefix) : false)
  const mentions = children.reduce((sum, metric) => sum + metric.mentions, 0)
  if (!mentions) return undefined
  const weighted = (key: 'positive' | 'neutral' | 'negative') => children.reduce((sum, metric) => sum + metric[key] * metric.mentions, 0) / mentions
  return { code: codes[0]!, mentions, positive: weighted('positive'), neutral: weighted('neutral'), negative: weighted('negative') }
}

export function boundarySentimentColor(metric?: LocationSentimentMetric): string {
  return !metric ? '#cbd5e1' : metric.positive >= metric.neutral && metric.positive >= metric.negative ? '#22c55e'
    : metric.negative >= metric.positive && metric.negative >= metric.neutral ? '#ef4444' : '#f59e0b'
}
