import { useId, useMemo, useState } from 'react'

export interface CoverageOption {
  id: string
  label: string
  detail?: string
  regionCode?: string
}

export default function CoverageMultiSelect({ label, options, selected, onChange, regionCode = '' }: {
  label: string
  options: CoverageOption[]
  selected: string[]
  onChange: (ids: string[]) => void
  regionCode?: string
}) {
  const [query, setQuery] = useState('')
  const searchId = useId()
  const visible = useMemo(() => options.filter(option =>
    (!regionCode || option.regionCode === regionCode) &&
    `${option.label} ${option.detail ?? ''}`.toLowerCase().includes(query.trim().toLowerCase()),
  ).sort((a, b) => a.label.localeCompare(b.label)), [options, query, regionCode])
  const chosen = new Set(selected)
  const toggle = (id: string) => onChange(chosen.has(id) ? selected.filter(value => value !== id) : [...selected, id])

  return <div className="space-y-3 md:col-span-2">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="text-sm font-semibold text-slate-700">{label}</span>
      <span className="text-xs text-slate-500" aria-live="polite">{selected.length} selected</span>
    </div>
    {selected.length > 0 && <div className="flex max-h-32 flex-wrap gap-2 overflow-y-auto">
      {selected.map(id => <button key={id} type="button" onClick={() => toggle(id)}
        aria-label={`Remove ${options.find(option => option.id === id)?.label ?? id}`}
        className="inline-flex max-w-full items-center gap-2 rounded-full bg-emerald-50 px-3 py-1 text-left text-xs font-medium text-emerald-800 ring-1 ring-inset ring-emerald-200">
        <span className="truncate">{options.find(option => option.id === id)?.label ?? id}</span><span aria-hidden="true">×</span>
      </button>)}
    </div>}
    <div className="overflow-hidden rounded-lg border border-slate-200">
      <div className="border-b border-slate-100 bg-slate-50 p-3">
        <label htmlFor={searchId} className="sr-only">Search {label.toLowerCase()}</label>
        <input id={searchId} type="search" value={query} onChange={event => setQuery(event.target.value)}
          placeholder={`Search ${label.toLowerCase()}`} className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100" />
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
          <button type="button" disabled={!visible.length} onClick={() => onChange([...new Set([...selected, ...visible.map(option => option.id)])])} className="font-semibold text-emerald-700 disabled:opacity-50">Select all shown ({visible.length})</button>
          <button type="button" disabled={!selected.length} onClick={() => onChange([])} className="text-slate-500 disabled:opacity-50">Clear selection</button>
        </div>
      </div>
      <div role="group" aria-label={label} className="grid max-h-64 gap-px overflow-y-auto bg-slate-100 sm:grid-cols-2">
        {visible.map(option => <label key={option.id} className={`flex cursor-pointer items-start gap-3 p-3 text-sm ${chosen.has(option.id) ? 'bg-emerald-50' : 'bg-white hover:bg-slate-50'}`}>
          <input type="checkbox" checked={chosen.has(option.id)} onChange={() => toggle(option.id)} className="mt-0.5 h-4 w-4 shrink-0 accent-emerald-700" />
          <span className="min-w-0"><span className="block font-medium text-slate-700">{option.label}</span>{option.detail && <span className="mt-0.5 block text-xs text-slate-500">{option.detail}</span>}</span>
        </label>)}
        {!visible.length && <p className="bg-white p-4 text-sm text-slate-500 sm:col-span-2">No matching options. Try another search or region.</p>}
      </div>
    </div>
    <p className="text-xs text-slate-500">Choose one or more. Selections stay selected when you search or change the region filter.</p>
  </div>
}
