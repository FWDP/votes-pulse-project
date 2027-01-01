import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useAuth } from '../../contexts/AuthContext'
import { getClientOptions, getClients, onboardClient } from '../../services/clientsApi'
import type { ClientCoverageKind, ClientCoverageOptions, ClientSummary } from '../../../../shared/clients'

const fieldClass = 'mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-100'
const labels: Record<ClientCoverageKind, string> = { region: 'Regional', locality: 'City / Municipality', 'party-list': 'Party-list' }

export default function ClientsPage() {
  const { fieldReportsSession } = useAuth()
  const token = fieldReportsSession?.token
  const [options, setOptions] = useState<ClientCoverageOptions>()
  const [clients, setClients] = useState<ClientSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [error, setError] = useState('')
  const [created, setCreated] = useState<ClientSummary>()
  const [saving, setSaving] = useState(false)
  const submitting = useRef(false)
  const [kind, setKind] = useState<ClientCoverageKind>('region')
  const [regionCode, setRegionCode] = useState('')
  const [localityCode, setLocalityCode] = useState('')
  const [partyListId, setPartyListId] = useState('')
  const [search, setSearch] = useState('')
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    if (!token) return
    const controller = new AbortController()
    setLoading(true); setLoadError('')
    void Promise.all([getClientOptions(token, controller.signal), getClients(token, controller.signal)])
      .then(([coverage, result]) => { if (!controller.signal.aborted) { setOptions(coverage); setClients(result.data) } })
      .catch(error => { if (!controller.signal.aborted) setLoadError(error.message) })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [token, retry])

  const localities = useMemo(() => (options?.localities ?? []).filter(unit => unit.regionCode === regionCode &&
    `${unit.name} ${unit.provinceName ?? ''}`.toLowerCase().includes(search.toLowerCase())).sort((a, b) => a.name.localeCompare(b.name)), [options, regionCode, search])
  const party = options?.partyLists.find(item => item.id === partyListId)
  const coverage = kind === 'party-list' ? party?.name : kind === 'region'
    ? options?.regions.find(unit => unit.code === regionCode)?.name : options?.localities.find(unit => unit.code === localityCode)?.name

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!token || submitting.current || !coverage) return
    const form = event.currentTarget
    const data = new FormData(form)
    if (data.get('password') !== data.get('confirmPassword')) { setError('The passwords do not match.'); return }
    submitting.current = true; setSaving(true); setError(''); setCreated(undefined)
    try {
      const result = await onboardClient(token, {
        clientName: String(data.get('clientName') ?? ''), displayName: String(data.get('displayName') ?? ''),
        email: String(data.get('email') ?? ''), username: String(data.get('username') ?? ''), password: String(data.get('password') ?? ''), coverageKind: kind,
        ...(kind === 'party-list' ? { partyListId, electionYear: party!.electionYear } : { coverageCode: kind === 'region' ? regionCode : localityCode }),
      })
      setClients(current => [result, ...current]); setCreated(result); form.reset()
      setRegionCode(''); setLocalityCode(''); setPartyListId(''); setSearch('')
    } catch (error) { setError(error instanceof Error ? error.message : 'Unable to create client.') }
    finally { submitting.current = false; setSaving(false) }
  }

  return <div className="mx-auto w-full max-w-7xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
    <div className="space-y-2">
      <p className="text-xs font-semibold uppercase tracking-widest text-slate-400">Administration</p>
      <h1 className="text-2xl font-bold tracking-tight text-slate-900">Clients</h1>
      <p className="max-w-2xl text-sm leading-6 text-slate-600">
        Create a client workspace, assign coverage, and set up the first client administrator.
      </p>
    </div>
    {loading && <p role="status" className="text-sm text-slate-500">Loading clients and coverage options…</p>}
    {loadError && <div role="alert" className="rounded-xl bg-rose-50 p-4 text-sm text-rose-700">{loadError} <button type="button" onClick={() => setRetry(value => value + 1)} className="ml-2 font-semibold underline">Retry</button></div>}
    {created && <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900"><strong>{created.clientName} is ready.</strong> Sign-in username: <strong>{created.username}</strong>. Coverage: {created.coverageLabel}. Share the initial password with the client through your agreed secure channel.</div>}
    {!loading && !loadError && options && <form onSubmit={submit} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6"><fieldset disabled={saving} className="min-w-0 space-y-6">
      <legend className="mb-5 text-lg font-semibold text-slate-900">Onboard a new client</legend>
      <div className="grid gap-4 md:grid-cols-2">
        <label className="text-sm font-medium text-slate-700">Client / organization name<input name="clientName" required maxLength={160} className={fieldClass} autoComplete="organization" /></label>
        <label className="text-sm font-medium text-slate-700">Administrator name<input name="displayName" required maxLength={160} className={fieldClass} autoComplete="name" /></label>
        <label className="text-sm font-medium text-slate-700">Contact email<input name="email" type="email" required maxLength={254} className={fieldClass} autoComplete="email" /></label>
        <label className="text-sm font-medium text-slate-700">Sign-in username<input name="username" required minLength={3} maxLength={160} className={fieldClass} autoComplete="off" autoCapitalize="none" spellCheck={false} /></label>
        <label className="text-sm font-medium text-slate-700">Initial password<input name="password" type="password" required minLength={12} maxLength={72} className={fieldClass} autoComplete="new-password" /><span className="mt-1 block text-xs font-normal text-slate-500">12 characters minimum; 72 UTF-8 bytes maximum.</span></label>
        <label className="text-sm font-medium text-slate-700">Confirm password<input name="confirmPassword" type="password" required minLength={12} maxLength={72} className={fieldClass} autoComplete="new-password" /></label>
      </div>
      <div className="grid gap-4 border-t border-slate-100 pt-5 md:grid-cols-2">
        <label className="text-sm font-medium text-slate-700">Coverage type<select value={kind} onChange={event => { setKind(event.target.value as ClientCoverageKind); setRegionCode(''); setLocalityCode(''); setPartyListId(''); setSearch('') }} className={fieldClass}>{Object.entries(labels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        {kind !== 'party-list' && <label className="text-sm font-medium text-slate-700">Region<select value={regionCode} required onChange={event => { setRegionCode(event.target.value); setLocalityCode(''); setSearch('') }} className={fieldClass}><option value="">Select region</option>{options.regions.map(unit => <option key={unit.code} value={unit.code}>{unit.name}</option>)}</select></label>}
        {kind === 'locality' && <><label className="text-sm font-medium text-slate-700">Find a city or municipality<input type="search" value={search} disabled={!regionCode} onChange={event => { setSearch(event.target.value); setLocalityCode('') }} className={fieldClass} placeholder="Search by place or province" /></label><label className="text-sm font-medium text-slate-700">City / Municipality<select value={localityCode} required disabled={!regionCode} onChange={event => setLocalityCode(event.target.value)} className={fieldClass}><option value="">{regionCode ? 'Select city or municipality' : 'Select region first'}</option>{localities.map(unit => <option key={unit.code} value={unit.code}>{unit.name}{unit.provinceName ? ` · ${unit.provinceName}` : ''}</option>)}</select></label></>}
        {kind === 'party-list' && <label className="text-sm font-medium text-slate-700">Party-list organization<select value={partyListId} required onChange={event => setPartyListId(event.target.value)} className={fieldClass}><option value="">Select party-list organization</option>{options.partyLists.map(item => <option key={item.id} value={item.id}>{item.name} ({item.electionYear})</option>)}</select></label>}
      </div>
      <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-600">{coverage ? `Assigned coverage: ${coverage}.` : 'Select the coverage to assign to this client.'} {kind === 'party-list' ? 'National coverage with a fixed party-list focus.' : 'Coverage is locked to the assigned area.'}</p>
      <p className="text-xs text-slate-500">Geography reference: {options.geographyDate}. Party-list organizations use the 2025 election dataset.</p>
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      <button type="submit" disabled={saving || !coverage} className="rounded-lg bg-emerald-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50">{saving ? 'Creating client…' : 'Create client and login'}</button>
    </fieldset></form>}
    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm"><h2 className="border-b border-slate-200 px-5 py-4 font-semibold text-slate-800">Onboarded clients</h2>
      {!clients.length && <p className="p-5 text-sm text-slate-500">{loading ? 'Loading…' : 'No clients onboarded through this page yet.'}</p>}
      {clients.length > 0 && <div className="overflow-x-auto"><table className="min-w-full text-left text-sm"><thead className="bg-slate-50 text-slate-500"><tr><th className="px-5 py-3">Client</th><th className="px-5 py-3">Administrator</th><th className="px-5 py-3">Coverage</th><th className="px-5 py-3">Created</th></tr></thead><tbody>{clients.map(client => <tr key={client.id} className="border-t border-slate-100 text-slate-700"><td className="px-5 py-3 font-medium">{client.clientName}</td><td className="px-5 py-3">{client.displayName}<div className="text-xs text-slate-500">{client.username} · {client.email}</div></td><td className="px-5 py-3">{client.coverageLabel}<div className="text-xs text-slate-500">{labels[client.coverageKind]}</div></td><td className="px-5 py-3">{new Date(client.createdAt).toLocaleDateString()}</td></tr>)}</tbody></table></div>}
    </section>
  </div>
}
