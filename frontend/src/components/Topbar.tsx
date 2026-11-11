import React from 'react'
import {
  getUserLicenseLabel,
  useAuth,
} from '../contexts/AuthContext'
import { useTenantWorkspace } from '../contexts/TenantWorkspaceContext'
import AdminControls from './AdminControls'

export default function Topbar() {
  const { user } = useAuth()
  const { tenant, workspace } = useTenantWorkspace()

  return (
    <header className="topbar bg-slate-800 text-white flex items-center justify-between px-4 py-3">
      <div className="flex items-center gap-4">
        <div className="text-sm font-semibold">{tenant?.name}</div>
        <div className="text-xs text-slate-300">{workspace?.name}</div>
      </div>
      <div className="flex items-center gap-3">
        <AdminControls />

        <div className="text-right text-xs text-slate-300">
          <div>{user?.displayName}</div>
          <div className="text-[9px] font-semibold tracking-wide text-amber-300">
            {getUserLicenseLabel(user)}
          </div>
        </div>
      </div>
    </header>
  )
}
