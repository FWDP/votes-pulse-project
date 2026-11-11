import React, { useState } from 'react'
import { ArrowRight, LockKeyhole, UserRound } from 'lucide-react'
import { Navigate } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'

export default function LoginPage() {
  const { user, signIn, authLoading } = useAuth()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  if (user) return <Navigate to="/votes/overview" replace />

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (submitting || authLoading) return
    setError('')
    setSubmitting(true)
    try {
      await signIn(username.trim(), password)
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Unable to sign in.')
    } finally {
      setPassword('')
      setSubmitting(false)
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-950 px-4 py-10 text-white">
      <div className="w-full max-w-md rounded-2xl border border-slate-700 bg-slate-900/90 p-6 shadow-2xl shadow-slate-950/60">
        <div className="mb-5 flex items-center gap-3">
          <div className="grid h-12 w-12 place-items-center rounded-xl bg-blue-600/20 text-blue-300">
            <LockKeyhole size={22} aria-hidden="true" />
          </div>
          <div>
            <div className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-400">Sign in</div>
            <div className="text-2xl font-black tracking-tight">VOTES</div>
          </div>
        </div>

        <p className="mb-5 text-sm text-slate-300">Local &amp; Regional Sentiment Dashboard</p>

        <form onSubmit={handleSubmit}>
        <label className="mb-4 block text-xs font-semibold uppercase tracking-[0.18em] text-slate-400">
          Username
          <div className="mt-2 flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-3 py-2">
            <UserRound size={16} className="text-slate-400" aria-hidden="true" />
            <input
              name="username"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              required
              maxLength={160}
              value={username}
              onChange={event => setUsername(event.target.value)}
              className="w-full bg-transparent pr-2 text-sm text-white outline-none"
            />
          </div>
        </label>

        <label className="mb-4 block text-xs font-semibold uppercase tracking-[0.18em] text-slate-400">
          Password
          <input
            name="password"
            type="password"
            autoComplete="current-password"
            required
            maxLength={1024}
            value={password}
            onChange={event => setPassword(event.target.value)}
            className="mt-2 w-full rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white outline-none focus:border-blue-500"
          />
        </label>
        {error && <p role="alert" className="text-sm text-red-300">{error}</p>}

        <button
          type="submit"
          disabled={submitting || authLoading}
          className="mt-5 flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-3 text-sm font-semibold transition hover:bg-blue-500 disabled:cursor-wait disabled:opacity-50"
        >
          {submitting ? 'Signing in…' : authLoading ? 'Checking session…' : 'Sign in'}
          <ArrowRight size={16} aria-hidden="true" />
        </button>
        </form>

      </div>
    </div>
  )
}
