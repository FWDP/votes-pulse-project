import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { acceptInvitation, inspectInvitation } from '../services/invitationsApi'
import type { InvitationDetails } from '../../../shared/clients'
import { useAuth } from '../contexts/AuthContext'

export default function AcceptInvitationPage() {
  const { user, signOut, signOutError } = useAuth()
  const [token, setToken] = useState(() => typeof window === 'undefined' ? '' : new URLSearchParams(window.location.hash.slice(1)).get('token') ?? '')
  const [loadVersion, setLoadVersion] = useState(0)
  const [details, setDetails] = useState<InvitationDetails>()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [accepted, setAccepted] = useState(false)
  const submitting = useRef(false)

  useEffect(() => {
    const loadNewLink = () => {
      const next = new URLSearchParams(window.location.hash.slice(1)).get('token')
      if (!next) return
      setToken(next); setDetails(undefined); setAccepted(false); setLoadVersion(version => version + 1)
    }
    window.addEventListener('hashchange', loadNewLink)
    return () => window.removeEventListener('hashchange', loadNewLink)
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true); setError('')
    // The link's credential stays out of request URLs and browser history.
    window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search)
    const previousReferrer = document.querySelector('meta[name="referrer"]')
    const referrer = previousReferrer ?? document.createElement('meta')
    referrer.setAttribute('name', 'referrer'); referrer.setAttribute('content', 'no-referrer')
    if (!previousReferrer) document.head.appendChild(referrer)
    if (!token) { setError('This invitation link is incomplete. Ask your administrator for a new invitation.'); setLoading(false); return () => controller.abort() }
    void inspectInvitation(token, controller.signal)
      .then(result => { if (!controller.signal.aborted) setDetails(result) })
      .catch(error => { if (!controller.signal.aborted) setError(error.message) })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [token, loadVersion])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting.current) return
    const form = event.currentTarget
    const data = new FormData(form)
    const password = String(data.get('password') ?? '')
    if (password !== data.get('confirmation')) { setError('The passwords do not match.'); return }
    if (password.length < 12 || new TextEncoder().encode(password).length > 72) { setError('Use at least 12 characters and at most 72 UTF-8 bytes.'); return }
    submitting.current = true; setSaving(true); setError('')
    try { await acceptInvitation(token, password); form.reset(); setAccepted(true) }
    catch (error) { setError(error instanceof Error ? error.message : 'Unable to activate your account.') }
    finally { submitting.current = false; setSaving(false) }
  }

  const fieldClass = 'mt-2 block w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2.5 text-sm text-white outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-500/20'
  return <div className="flex min-h-screen items-center justify-center bg-slate-950 px-4 py-10 text-white">
    <div className="w-full max-w-md space-y-5 rounded-2xl border border-slate-700 bg-slate-900 p-6 shadow-xl">
      <div><p className="text-xs font-semibold uppercase tracking-widest text-blue-300">VOTES invitation</p><h1 className="mt-2 text-2xl font-bold">{accepted ? 'Your account is ready' : 'Set up your account'}</h1></div>
      {loading && <p role="status" className="text-sm text-slate-300">Checking your invitation…</p>}
      {error && <p role="alert" className="rounded-lg bg-red-950/50 p-3 text-sm text-red-200">{error}</p>}
      {accepted ? <div className="space-y-4">
        <p role="status" className="text-sm text-slate-300">Sign in with username <strong className="text-white">{details?.username}</strong> and the password you just set.</p>
        {signOutError && <p role="alert" className="text-sm text-red-200">{signOutError}</p>}
        {user ? <button type="button" onClick={() => void signOut()} className="rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white">Sign out of the current account first</button>
          : <Link to="/login" className="inline-block rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white">Go to sign in</Link>}
      </div>
        : details && <>
          <div className="space-y-1 rounded-lg bg-slate-800 p-4 text-sm"><p className="font-semibold">{details.clientName}</p><p className="text-slate-300">{details.displayName} · {details.email}</p><p className="text-slate-400">Username: {details.username}</p><p className="text-slate-400">Coverage: {details.coverageLabel}</p></div>
          <form onSubmit={submit} className="space-y-4"><fieldset disabled={saving} className="space-y-4">
            <label className="block text-sm font-medium text-slate-200">Create password<input name="password" type="password" required minLength={12} maxLength={72} autoComplete="new-password" className={fieldClass} /></label>
            <label className="block text-sm font-medium text-slate-200">Confirm password<input name="confirmation" type="password" required minLength={12} maxLength={72} autoComplete="new-password" className={fieldClass} /></label>
            <p className="text-xs text-slate-400">At least 12 characters. This invitation expires {new Date(details.expiresAt).toLocaleString()}.</p>
            <button type="submit" disabled={saving} className="w-full rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold disabled:opacity-50">{saving ? 'Activating…' : 'Activate account'}</button>
          </fieldset></form>
        </>}
      {!details && !loading && <div className="flex items-center gap-4">
        {token && <button type="button" onClick={() => setLoadVersion(version => version + 1)} className="text-sm text-blue-300 underline">Retry invitation</button>}
        <Link to="/login" className="text-sm text-blue-300 underline">Back to sign in</Link>
      </div>}
    </div>
  </div>
}
