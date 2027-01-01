import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { ClientCoverageInput, ClientCoverageKind, ClientCoverageOptions, ClientSummary } from '../../../../shared/clients'
import ClientCoverageFields from './ClientCoverageFields'

export default function ClientCoverageEditor({ client, options, busy, onSave, onClose }: {
  client: ClientSummary; options: ClientCoverageOptions; busy: boolean
  onSave: (input: ClientCoverageInput) => Promise<void>; onClose: () => void
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  const submitting = useRef(false)
  const [kind, setKind] = useState<ClientCoverageKind>(client.coverageKind)
  const [selected, setSelected] = useState(client.coverageAssignments.map(area => area.id))
  const [region, setRegion] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  useEffect(() => { heading.current?.focus(); heading.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }) }, [])
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy || submitting.current || !selected.length) return
    submitting.current = true; setSaving(true); setError('')
    try {
      await onSave({ coverageKind: kind, ...(kind === 'party-list'
        ? { partyListIds: selected, electionYear: options.partyLists.find(party => party.id === selected[0])?.electionYear }
        : { coverageCodes: selected }) })
    } catch (error) { setError(error instanceof Error ? error.message : 'Unable to save coverage.') }
    finally { submitting.current = false; setSaving(false) }
  }
  return <section aria-labelledby="edit-client-coverage" className="rounded-xl border border-emerald-200 bg-white p-5 shadow-sm sm:p-6">
    <h2 id="edit-client-coverage" ref={heading} tabIndex={-1} className="text-lg font-semibold text-slate-900">Edit coverage · {client.clientName}</h2>
    <p className="mt-2 text-sm text-slate-600">Update the coverage type and assigned selections. The client will sign in again to load the new coverage.</p>
    <form onSubmit={submit} className="mt-5"><fieldset disabled={saving || busy} className="min-w-0 space-y-5">
      <ClientCoverageFields options={options} kind={kind} onKindChange={value => { setKind(value); setSelected([]); setRegion('') }} selected={selected} onSelectionChange={setSelected} regionCode={region} onRegionChange={setRegion} />
      <p className="text-sm text-slate-600">{selected.length ? `${selected.length} selection(s) assigned. All selections are combined by default.` : 'Select at least one coverage option.'}</p>
      {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
      <div className="flex flex-wrap gap-3">
        <button type="submit" disabled={!selected.length || saving || busy} className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50">{saving ? 'Saving coverage…' : 'Save coverage'}</button>
        <button type="button" onClick={onClose} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700">Cancel</button>
      </div>
    </fieldset></form>
  </section>
}
