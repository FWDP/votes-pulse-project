import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { BoundaryFeature, BoundaryFeatureCollection, GeoJsonPosition } from '../../types/geography'
import type { LocationSentimentMetric } from '../../types/sentiment'
import { fitGeoJsonPoints } from '../../utils/geojson'
import { boundarySentimentColor, resolveBoundarySentiment } from '../../utils/boundarySentiment'

interface GeoJsonMapProps {
    data: BoundaryFeatureCollection
    metrics?: LocationSentimentMetric[]
    onAreaClick?: (key: string, feature: BoundaryFeature) => void
    selectedKey?: string | null
    height?: number
    ariaLabel?: string
}

const getPolygons = (feature: BoundaryFeature): GeoJsonPosition[][][] => !feature.geometry ? []
    : feature.geometry.type === 'Polygon' ? [feature.geometry.coordinates] : feature.geometry.coordinates
const getFeatureName = (feature: BoundaryFeature) => feature.properties.label ?? feature.properties.city_name
    ?? feature.properties.prov_name ?? feature.properties.reg_name ?? feature.properties.psgc_name ?? 'Administrative area'
const getFeatureCode = (feature: BoundaryFeature) => feature.properties.legislativeDistrictId
    ?? feature.properties.psgc_10d ?? feature.properties.psgc_code
const featureKey = (feature: BoundaryFeature, index: number) => getFeatureCode(feature) ?? feature.id ?? String(index)
const pointsOf = (feature: BoundaryFeature) => getPolygons(feature).flatMap(polygon => polygon.flat())

function projectFeatures(features: BoundaryFeature[], width: number, height: number) {
    const fit = fitGeoJsonPoints(features.flatMap(pointsOf), width, height)
    if (!fit) return []
    return features.filter(feature => feature.geometry).map(feature => {
        const path = getPolygons(feature).map(polygon => polygon.map(ring => ring
            .filter(point => point.every(Number.isFinite))
            .map((point, index) => {
                const [x, y] = fit.project(point)
                return `${index === 0 ? 'M' : 'L'}${x.toFixed(2)},${y.toFixed(2)}`
            }).join(' ') + ' Z').join(' ')).join(' ')
        return { feature, path }
    })
}

const percentage = (value: number) => `${new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 }).format(value)}%`

function AreaSentimentLegend({ name, metric }: { name: string; metric?: LocationSentimentMetric }) {
    return <div className="mt-2 space-y-1 border-t border-slate-100 pt-2 text-[10px] leading-4" role="group" aria-label={`Sentiment for ${name}`}>
        {metric ? <>
            {[
                { label: 'Positive', value: metric.positive, color: '#22c55e' },
                { label: 'Mixed', value: metric.neutral, color: '#f59e0b' },
                { label: 'Negative', value: metric.negative, color: '#ef4444' },
            ].map(item => <div key={item.label} className="flex flex-wrap items-center gap-x-1 text-slate-600">
                <i aria-hidden="true" className="h-2 w-2 shrink-0 rounded-sm" style={{ backgroundColor: item.color }} />
                <span className="min-w-0 flex-1">{item.label}</span>
                <span className="font-semibold tabular-nums text-slate-800">{percentage(item.value)}</span>
            </div>)}
            <div className="pt-1 text-slate-500">{new Intl.NumberFormat('en-US').format(metric.mentions)} mentions</div>
        </> : <p className="font-normal text-slate-500">Area sentiment unavailable.</p>}
    </div>
}

export default function GeoJsonMap({ data, metrics = [], onAreaClick, selectedKey = null, height = metrics.length ? 470 : 390, ariaLabel = 'Geographic boundary map' }: GeoJsonMapProps) {
    const [hoveredCode, setHoveredCode] = useState<string | null>(null)
    const [focusCode, setFocusCode] = useState('')
    const [mode, setMode] = useState<'together' | 'areas'>('together')
    const viewport = useRef<HTMLDivElement>(null)
    const focusSelect = useRef<HTMLSelectElement>(null)
    const [size, setSize] = useState({ width: 480, height: 280 })
    const labelId = useId()
    const features = useMemo(() => data.features.filter(feature => feature.geometry), [data])
    const keys = useMemo(() => new Map(features.map((feature, index) => [feature, featureKey(feature, index)])), [features])
    const focused = features.find(feature => keys.get(feature) === focusCode)
    const multiple = features.length > 1
    const areaMode = multiple && mode === 'areas' && Boolean(focused)
    const sideBySide = multiple && !areaMode

    useEffect(() => { setFocusCode(''); setHoveredCode(null) }, [data])
    useEffect(() => { if (focusCode) focusSelect.current?.focus({ preventScroll: true }) }, [focusCode])
    useEffect(() => {
        const element = viewport.current
        if (!element) return
        const update = () => {
            const { width, height } = element.getBoundingClientRect()
            if (width > 0 && height > 0) setSize(current => current.width === width && current.height === height ? current : { width, height })
        }
        update()
        if (typeof ResizeObserver === 'undefined') {
            window.addEventListener('resize', update)
            return () => window.removeEventListener('resize', update)
        }
        const observer = new ResizeObserver(update)
        observer.observe(element)
        return () => observer.disconnect()
    }, [])

    const projected = useMemo(() => sideBySide ? [] : projectFeatures(focused ? [focused] : features, size.width, size.height), [features, focused, size, sideBySide])
    const cards = useMemo(() => sideBySide ? features.map(feature => projectFeatures([feature], 180, 130)[0]) : [], [features, sideBySide])
    const metricByFeature = useMemo(() => new Map(features.map(feature => [feature, resolveBoundarySentiment(feature, metrics)])), [features, metrics])
    const color = (feature: BoundaryFeature) => boundarySentimentColor(metricByFeature.get(feature))
    const hoveredFeature = features.find(feature => keys.get(feature) === hoveredCode)
    const fitAll = () => { setFocusCode(''); setHoveredCode(null); setMode('together') }
    const focusArea = (feature: BoundaryFeature) => { setFocusCode(keys.get(feature)!); setHoveredCode(null); setMode('areas') }

    return <div className="flex w-full min-w-0 flex-col overflow-hidden rounded-xl bg-slate-50" style={{ height }} data-map-container>
        {multiple && <div className="shrink-0 space-y-2 border-b border-slate-200 bg-white p-2">
            <div className="flex items-center justify-between gap-2">
            <div className="inline-flex rounded-lg border border-slate-200 p-0.5" role="group" aria-label="Map layout">
                <button type="button" aria-pressed={!areaMode} onClick={fitAll} className={`rounded-md px-2 py-1.5 text-xs font-semibold ${!areaMode ? 'bg-slate-800 text-white' : 'text-slate-600'}`}>Together</button>
                <button type="button" aria-pressed={areaMode} onClick={() => focusArea(focused ?? features[0])} className={`rounded-md px-2 py-1.5 text-xs font-semibold ${areaMode ? 'bg-slate-800 text-white' : 'text-slate-600'}`}>Per area</button>
            </div>
            <button type="button" onClick={fitAll} className="shrink-0 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs font-semibold text-slate-700">Fit all</button>
            </div>
            <label htmlFor={labelId} className="sr-only">Focus map area</label>
            <select ref={focusSelect} id={labelId} value={areaMode ? focusCode : ''} onChange={event => { setFocusCode(event.target.value); setMode(event.target.value ? 'areas' : 'together'); setHoveredCode(null) }} className="block w-full min-w-0 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-700" aria-label="Focus map area">
                <option value="">All {features.length} areas</option>
                {features.map(feature => <option key={keys.get(feature)} value={keys.get(feature)}>{getFeatureName(feature)}</option>)}
            </select>
        </div>}

        <div ref={viewport} className="relative min-h-0 w-full min-w-0 flex-1 overflow-hidden" data-map-viewport>
            {sideBySide ? <div className="grid h-full grid-cols-2 content-start gap-2 overflow-y-auto p-2" role="group" aria-label="Side-by-side area maps">
                {cards.map(item => item && <button key={keys.get(item.feature)} type="button" onClick={() => focusArea(item.feature)} className="min-w-0 rounded-lg border border-slate-200 bg-white p-2 text-left hover:border-slate-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500" aria-label={`Focus ${getFeatureName(item.feature)}`}>
                    <svg viewBox="0 0 180 130" className="h-24 w-full" role="img" aria-label={`${getFeatureName(item.feature)} boundary`}><path d={item.path} fill={color(item.feature)} fillRule="evenodd" stroke={keys.get(item.feature) === selectedKey ? '#000000' : '#64748b'} strokeWidth={keys.get(item.feature) === selectedKey ? 1.5 : 0.7} vectorEffect="non-scaling-stroke" /></svg>
                    <span title={getFeatureName(item.feature)} className="mt-1 line-clamp-2 min-h-8 break-words text-xs font-semibold leading-4 text-slate-700">{getFeatureName(item.feature)}</span>
                    <AreaSentimentLegend name={getFeatureName(item.feature)} metric={metricByFeature.get(item.feature)} />
                </button>)}
            </div> : <svg viewBox={`0 0 ${size.width} ${size.height}`} width="100%" height="100%" preserveAspectRatio="xMidYMid meet" className="block" role="img" aria-label={ariaLabel}>
                <g>{projected.map(item => <path key={keys.get(item.feature)} d={item.path} fill={color(item.feature)} fillRule="evenodd" stroke={keys.get(item.feature) === selectedKey ? '#000000' : '#64748b'} strokeWidth={projected.length > 100 ? 0.35 : 0.7} vectorEffect="non-scaling-stroke"
                    className="cursor-pointer transition-colors duration-150" onMouseEnter={() => setHoveredCode(keys.get(item.feature)!)} onMouseLeave={() => setHoveredCode(null)} onFocus={() => setHoveredCode(keys.get(item.feature)!)} onBlur={() => setHoveredCode(null)}
                    onClick={() => onAreaClick?.(keys.get(item.feature)!, item.feature)} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onAreaClick?.(keys.get(item.feature)!, item.feature) } }} tabIndex={0} aria-label={getFeatureName(item.feature)}>
                    <title>{getFeatureName(item.feature)}</title>
                </path>)}</g>
            </svg>}
        </div>

        {!sideBySide && projected.length === 1 && <div className="shrink-0 bg-white px-3 pb-2">
            <AreaSentimentLegend name={getFeatureName(projected[0].feature)} metric={metricByFeature.get(projected[0].feature)} />
        </div>}

        <div className="flex h-14 shrink-0 items-center overflow-hidden border-t border-slate-200 bg-white px-3 py-2 text-xs text-slate-500" aria-live="polite"><p className="line-clamp-2">
            {hoveredFeature ? <><span className="font-semibold text-slate-700">{getFeatureName(hoveredFeature)}</span><span className="ml-2">{hoveredFeature.properties.legislativeDistrictId ? 'District' : 'PSGC'} {getFeatureCode(hoveredFeature)}</span></>
                : sideBySide ? 'Areas shown side by side at separate scales. Choose one for a closer look.'
                    : focused ? <span className="font-semibold text-slate-700">{getFeatureName(focused)}</span>
                        : `${features.length} ${multiple ? 'areas' : 'area'} fitted to the frame. Hover or focus for details.`}
        </p></div>
    </div>
}
