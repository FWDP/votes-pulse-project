import { useMemo } from 'react'
import type { ClientCoverageKind, ClientCoverageOptions } from '../../../../shared/clients'
import CoverageMultiSelect, { type CoverageOption } from './CoverageMultiSelect'

export const clientFieldClass = 'mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-100'
export const clientCoverageLabels: Record<ClientCoverageKind, string> = { region: 'Regional', locality: 'City / Municipality', 'party-list': 'Party-list' }

export default function ClientCoverageFields({ options, kind, onKindChange, selected, onSelectionChange, regionCode, onRegionChange }: {
  options: ClientCoverageOptions; kind: ClientCoverageKind; onKindChange: (kind: ClientCoverageKind) => void
  selected: string[]; onSelectionChange: (ids: string[]) => void; regionCode: string; onRegionChange: (code: string) => void
}) {
  const coverageOptions = useMemo<CoverageOption[]>(() => {
    if (kind === 'region') return options.regions.map(unit => ({ id: unit.code, label: unit.name }))
    if (kind === 'party-list') return options.partyLists.map(party => ({ id: party.id, label: party.name, detail: `${party.electionYear} elections` }))
    return options.localities.map(unit => ({ id: unit.code, label: unit.name, regionCode: unit.regionCode,
      detail: [unit.provinceName, options.regions.find(region => region.code === unit.regionCode)?.name].filter(Boolean).join(' · '),
    }))
  }, [options, kind])
  return <div className="grid gap-4 md:grid-cols-2">
    <label className="text-sm font-medium text-slate-700">Coverage type<select value={kind} onChange={event => onKindChange(event.target.value as ClientCoverageKind)} className={clientFieldClass}>{Object.entries(clientCoverageLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
    {kind === 'locality' && <label className="text-sm font-medium text-slate-700">Filter by region<select value={regionCode} onChange={event => onRegionChange(event.target.value)} className={clientFieldClass}><option value="">All regions</option>{options.regions.map(unit => <option key={unit.code} value={unit.code}>{unit.name}</option>)}</select></label>}
    <CoverageMultiSelect key={kind} label={kind === 'region' ? 'Regions' : kind === 'locality' ? 'Cities and municipalities' : 'Party-list organizations'} options={coverageOptions} selected={selected} onChange={onSelectionChange} regionCode={kind === 'locality' ? regionCode : ''} />
  </div>
}
