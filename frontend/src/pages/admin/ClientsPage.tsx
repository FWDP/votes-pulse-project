import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useAuth } from '../../contexts/AuthContext'
import { getClientOptions, getClients, onboardClient, resendInvitation, updateClientCoverage, updateClientStatus } from '../../services/clientsApi'
import type { ClientCoverageInput, ClientCoverageKind, ClientCoverageOptions, ClientSummary } from '../../../../shared/clients'
import ClientCoverageFields, { clientFieldClass as fieldClass, clientCoverageLabels as labels } from '../../components/admin/ClientCoverageFields'
import ClientCoverageEditor from '../../components/admin/ClientCoverageEditor'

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
  const [setupMode, setSetupMode] = useState<'email' | 'manual'>('manual')
  const [resending, setResending] = useState('')
  const submitting = useRef(false)
  const [kind, setKind] = useState<ClientCoverageKind>('region')
  const [regionCode, setRegionCode] = useState('')
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [retry, setRetry] = useState(0)
  const [editing, setEditing] = useState<ClientSummary>()
  const [confirmingStatus, setConfirmingStatus] = useState('')
  const [changing, setChanging] = useState('')
  const [managementMessage, setManagementMessage] = useState('')
  const changingRef = useRef(false)

  useEffect(() => {
    if (!token) return
    const controller = new AbortController()
    setLoading(true); setLoadError('')
    void Promise.all([getClientOptions(token, controller.signal), getClients(token, controller.signal)])
      .then(([coverage, result]) => { if (!controller.signal.aborted) { setOptions(coverage); setClients(result.data); setSetupMode(coverage.emailInvitationsAvailable ? 'email' : 'manual') } })
      .catch(error => { if (!controller.signal.aborted) setLoadError(error.message) })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [token, retry])

  const coverage = selectedIds.length ? `${selectedIds.length} ${kind === 'party-list' ? 'party-list organization(s)' : 'area(s)'} selected` : ''

  function replaceClient(result: ClientSummary) {
    setClients(current => current.map(client => client.id === result.id ? result : client))
    setCreated(current => current?.id === result.id ? undefined : current)
  }

  async function saveCoverage(input: ClientCoverageInput) {
    if (!token || !editing || changingRef.current) throw new Error('Wait for the current update to finish.')
    changingRef.current = true; setChanging(editing.id); setManagementMessage('')
    try {
      const result = await updateClientCoverage(token, editing.id, input)
      replaceClient(result); setEditing(undefined)
      setManagementMessage(`${result.clientName}'s coverage was updated. The client must sign in again.`)
    } finally { changingRef.current = false; setChanging('') }
  }

  async function changeStatus(client: ClientSummary) {
    if (!token || changingRef.current) return
    changingRef.current = true; setChanging(client.id); setError(''); setManagementMessage('')
    try {
      const result = await updateClientStatus(token, client.id, client.accountStatus === 'inactive' ? 'active' : 'inactive')
      replaceClient(result); setConfirmingStatus(''); setEditing(undefined)
      setManagementMessage(result.accountStatus === 'inactive'
        ? `${result.clientName} was deactivated. Workspace access and existing sessions have ended.`
        : result.accountStatus === 'invited' ? `${result.clientName} was reactivated and still needs to accept an invitation. Resend the invitation to continue.`
          : `${result.clientName} was reactivated. The client can sign in again.`)
    } catch (error) { setError(error instanceof Error ? error.message : 'Unable to update client status.') }
    finally { changingRef.current = false; setChanging('') }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!token || submitting.current || !coverage) return
    const form = event.currentTarget
    const data = new FormData(form)
    if (setupMode === 'manual' && data.get('password') !== data.get('confirmPassword')) { setError('The passwords do not match.'); return }
    submitting.current = true; setSaving(true); setError(''); setCreated(undefined)
    try {
      const result = await onboardClient(token, {
        clientName: String(data.get('clientName') ?? ''), displayName: String(data.get('displayName') ?? ''),
        email: String(data.get('email') ?? ''), username: String(data.get('username') ?? ''), coverageKind: kind,
        ...(setupMode === 'email' ? { sendInvitation: true } : { password: String(data.get('password') ?? '') }),
        ...(kind === 'party-list' ? { partyListIds: selectedIds, electionYear: options!.partyLists.find(party => party.id === selectedIds[0])!.electionYear }
          : { coverageCodes: selectedIds }),
      })
      setClients(current => [result, ...current]); setCreated(result); form.reset()
      setRegionCode(''); setSelectedIds([])
    } catch (error) { setError(error instanceof Error ? error.message : 'Unable to create client.') }
    finally { submitting.current = false; setSaving(false) }
  }

  async function resend(clientId: string) {
    if (!token || resending) return
    setResending(clientId); setError('')
    try {
      const invitation = await resendInvitation(token, clientId)
      setClients(current => current.map(client => client.id === clientId ? { ...client, invitation } : client))
      setCreated(current => current?.id === clientId ? { ...current, invitation } : current)
      if (invitation.status === 'failed') setError('The invitation could not be sent. Check email delivery settings before retrying.')
    } catch (error) { setError(error instanceof Error ? error.message : 'Unable to resend invitation.') }
    finally { setResending('') }
  }

  return <div className="mx-auto w-full max-w-7xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
    <div className="space-y-2">
      <p className="text-xs font-semibold uppercase tracking-widest text-slate-400">Administration</p>
      <h1 className="text-2xl font-bold tracking-tight text-slate-900">Clients</h1>
      <p className="max-w-2xl text-sm leading-6 text-slate-600">
        Create client workspaces, manage account access, and update assigned coverage.
      </p>
    </div>
    {loading && <p role="status" className="text-sm text-slate-500">Loading clients and coverage options…</p>}
    {loadError && <div role="alert" className="rounded-xl bg-rose-50 p-4 text-sm text-rose-700">{loadError} <button type="button" onClick={() => setRetry(value => value + 1)} className="ml-2 font-semibold underline">Retry</button></div>}
    {error && <p role="alert" className="rounded-xl bg-rose-50 p-4 text-sm text-rose-700">{error}</p>}
    {managementMessage && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">{managementMessage}</p>}
    {created && <div role="status" className={`rounded-xl border p-4 text-sm ${created.invitation?.status === 'failed' ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-emerald-200 bg-emerald-50 text-emerald-900'}`}>
      <strong>{created.clientName} was created.</strong> Username: <strong>{created.username}</strong>. Coverage: {created.coverageLabel}.{' '}
      {created.accountStatus !== 'invited' ? 'Share the initial password through your agreed secure channel.'
        : created.invitation?.status === 'sent' ? `An invitation was sent to ${created.email}. The client will set their own password.`
          : created.invitation?.status === 'failed' ? 'The invitation email failed. The account is pending activation; use Resend invitation after checking email settings.'
            : 'The account is pending activation. Email delivery has not been confirmed.'}
    </div>}
    {!loading && !loadError && options && <form onSubmit={submit} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6"><fieldset disabled={saving} className="min-w-0 space-y-6">
      <legend className="mb-5 text-lg font-semibold text-slate-900">Onboard a new client</legend>
      <div className="grid gap-4 md:grid-cols-2">
        <label className="text-sm font-medium text-slate-700">Client / organization name<input name="clientName" required maxLength={160} className={fieldClass} autoComplete="organization" /></label>
        <label className="text-sm font-medium text-slate-700">Administrator name<input name="displayName" required maxLength={160} className={fieldClass} autoComplete="name" /></label>
        <label className="text-sm font-medium text-slate-700">Contact email<input name="email" type="email" required maxLength={254} className={fieldClass} autoComplete="email" /></label>
        <label className="text-sm font-medium text-slate-700">Sign-in username<input name="username" required minLength={3} maxLength={160} className={fieldClass} autoComplete="off" autoCapitalize="none" spellCheck={false} /></label>
        <div className="space-y-2 md:col-span-2">
          <label className="block text-sm font-medium text-slate-700">Account setup<select value={setupMode} onChange={event => setSetupMode(event.target.value as 'email' | 'manual')} className={fieldClass}>
            <option value="email" disabled={!options.emailInvitationsAvailable}>Email invitation · Client sets their password</option>
            <option value="manual">Manual setup · Set an initial password</option>
          </select></label>
          <p className="text-xs text-slate-500">{options.emailInvitationsAvailable ? 'Invitation links are valid for 72 hours and can be used once.' : 'Email delivery needs configuration. Manual account setup is available in the meantime.'}</p>
        </div>
        {setupMode === 'manual' && <>
        <label className="text-sm font-medium text-slate-700">Initial password<input name="password" type="password" required minLength={12} maxLength={72} className={fieldClass} autoComplete="new-password" /><span className="mt-1 block text-xs font-normal text-slate-500">12 characters minimum; 72 UTF-8 bytes maximum.</span></label>
        <label className="text-sm font-medium text-slate-700">Confirm password<input name="confirmPassword" type="password" required minLength={12} maxLength={72} className={fieldClass} autoComplete="new-password" /></label>
        </>}
      </div>
      <div className="border-t border-slate-100 pt-5">
        <ClientCoverageFields options={options} kind={kind} onKindChange={value => { setKind(value); setRegionCode(''); setSelectedIds([]) }} selected={selectedIds} onSelectionChange={setSelectedIds} regionCode={regionCode} onRegionChange={setRegionCode} />
      </div>
      <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-600">{coverage || 'Select at least one coverage option for this client.'} Access is limited to the assigned selections.</p>
      <p className="text-xs text-slate-500">Geography reference: {options.geographyDate}. Party-list organizations use the 2025 election dataset.</p>
      <button type="submit" disabled={saving || !coverage} className="rounded-lg bg-emerald-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50">{saving ? 'Creating client…' : setupMode === 'email' ? 'Create client and send invitation' : 'Create client and login'}</button>
    </fieldset></form>}
    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm"><h2 className="border-b border-slate-200 px-5 py-4 font-semibold text-slate-800">Onboarded clients</h2>
      {!clients.length && <p className="p-5 text-sm text-slate-500">{loading ? 'Loading…' : 'No clients onboarded through this page yet.'}</p>}
      {clients.length > 0 && <div className="overflow-x-auto"><table className="min-w-full text-left text-sm">
        <thead className="bg-slate-50 text-slate-500"><tr>
          <th className="px-5 py-3">Client</th><th className="px-5 py-3">Administrator</th>
          <th className="px-5 py-3">Coverage</th><th className="px-5 py-3">Account</th><th className="px-5 py-3">Actions</th><th className="px-5 py-3">Created</th>
        </tr></thead>
        <tbody>{clients.map(client => <tr key={client.id} className="border-t border-slate-100 text-slate-700">
          <td className="px-5 py-3 font-medium">{client.clientName}</td>
          <td className="px-5 py-3">{client.displayName}<div className="text-xs text-slate-500">{client.username} · {client.email}</div></td>
          <td className="px-5 py-3">{client.coverageLabel}<div className="text-xs text-slate-500">{labels[client.coverageKind]}</div>
            {client.coverageAssignments.length > 1 && <details className="mt-2 text-xs"><summary className="cursor-pointer text-blue-700">View assigned selections</summary><ul className="mt-2 max-h-40 space-y-1 overflow-y-auto">{client.coverageAssignments.map(area => <li key={area.id}>{area.label}</li>)}</ul></details>}
          </td>
          <td className="px-5 py-3">
            {client.accountStatus === 'inactive' ? <span className="text-xs font-semibold text-rose-700">Inactive</span> : client.accountStatus !== 'invited' ? <span className="text-xs font-semibold text-emerald-700">Active</span> : <div className="space-y-2">
              <div className={`text-xs font-semibold ${client.invitation?.status === 'failed' ? 'text-amber-700' : 'text-slate-600'}`}>
                {client.invitation?.status === 'sent' ? 'Invitation sent · Awaiting activation' : client.invitation?.status === 'failed' ? 'Email failed · Awaiting activation' : client.invitation?.status === 'expired' ? 'Invitation expired' : client.invitation?.status === 'revoked' ? 'Invitation revoked · Resend required' : 'Invitation pending'}
              </div>
              <button type="button" disabled={Boolean(resending) || Boolean(changing) || !options?.emailInvitationsAvailable} onClick={() => void resend(client.id)} className="text-xs font-semibold text-blue-700 underline disabled:opacity-50">
                {resending === client.id ? 'Sending…' : 'Resend invitation'}
              </button>
            </div>}
          </td>
          <td className="px-5 py-3"><div className="flex min-w-36 flex-col items-start gap-2">
            <button type="button" disabled={Boolean(changing) || Boolean(resending) || !options} onClick={() => { setEditing(client); setConfirmingStatus(''); setManagementMessage('') }} className="text-xs font-semibold text-blue-700 underline disabled:opacity-50">Edit coverage<span className="sr-only"> for {client.clientName}</span></button>
            <button type="button" disabled={Boolean(changing) || Boolean(resending)} onClick={() => setConfirmingStatus(client.id)} className={`text-xs font-semibold underline disabled:opacity-50 ${client.accountStatus === 'inactive' ? 'text-emerald-700' : 'text-rose-700'}`}>{client.accountStatus === 'inactive' ? 'Reactivate' : 'Deactivate'}<span className="sr-only"> {client.clientName}</span></button>
            {confirmingStatus === client.id && <div className="max-w-64 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs" role="group" aria-label={`Confirm status change for ${client.clientName}`}>
              <p>{client.accountStatus === 'inactive' ? 'Restore this client’s access? Pending invitations will still require activation.' : 'Deactivate this client? Workspace access, existing sessions, and pending invitation links will be revoked.'}</p>
              <div className="mt-3 flex gap-3">
                <button type="button" disabled={Boolean(changing)} onClick={() => void changeStatus(client)} className="font-semibold text-slate-900 underline disabled:opacity-50">{changing === client.id ? 'Updating…' : client.accountStatus === 'inactive' ? 'Confirm reactivation' : 'Confirm deactivation'}</button>
                <button type="button" disabled={Boolean(changing)} onClick={() => setConfirmingStatus('')} className="text-slate-600 underline">Cancel</button>
              </div>
            </div>}
          </div></td>
          <td className="px-5 py-3">{new Date(client.createdAt).toLocaleDateString()}</td>
        </tr>)}</tbody>
      </table></div>}
    </section>
    {editing && options && <ClientCoverageEditor key={editing.id} client={editing} options={options} busy={Boolean(changing) || Boolean(resending)} onSave={saveCoverage} onClose={() => setEditing(undefined)} />}
  </div>
}
