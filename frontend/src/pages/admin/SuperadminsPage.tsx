import React from 'react'
import { Link } from 'react-router-dom'
import {
  getUserLicenseLabel,
  type TestUser,
  useAuth,
} from '../../contexts/AuthContext'

export default function SuperadminsPage() {
  const { user } = useAuth()
  const accounts: TestUser[] = user ? [user] : []

  return (
    <div className="p-6">
      <div className="mb-5">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-400">Administration</p>
        <h2 className="mt-2 text-2xl font-bold text-slate-900">Superadmins</h2>
      </div>

      <div className="grid gap-6 xl:grid-cols-[1.2fr_0.8fr]">
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-200 bg-slate-50 px-4 py-3 font-semibold text-slate-700">
            Signed-in account
          </div>
          <table className="min-w-full text-left text-sm text-slate-700">
            <thead className="bg-slate-50">
              <tr>
                <th className="px-4 py-3 font-semibold">User</th>
                <th className="px-4 py-3 font-semibold">License</th>
                <th className="px-4 py-3 font-semibold">Coverage</th>
              </tr>
            </thead>
            <tbody>
              {accounts.map((user: TestUser) => (
                <tr key={user.id} className="border-t border-slate-200">
                  <td className="px-4 py-3">
                    <div className="font-medium text-slate-800">{user.displayName}</div>
                    <div className="text-xs text-slate-500">{user.email}</div>
                  </td>
                  <td className="px-4 py-3">
                    <span className="inline-flex rounded-full bg-amber-50 px-2.5 py-1 text-[10px] font-bold tracking-wide text-amber-800 ring-1 ring-inset ring-amber-200">
                      {getUserLicenseLabel(user)}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-slate-600">{user.homeLocation ?? 'Assigned area'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="text-lg font-semibold text-slate-800">Account provisioning</h3>
          <p className="mt-3 text-sm text-slate-600">Onboard a client with regional, city/municipality, or party-list coverage from Clients.</p>
          <Link to="/votes/admin/clients" className="mt-4 inline-block font-semibold text-emerald-700">Manage clients →</Link>
        </div>
      </div>
    </div>
  )
}
