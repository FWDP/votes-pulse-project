import assert from 'node:assert/strict'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { AuthProvider } from '../src/contexts/AuthContext'
import LoginPage from '../src/pages/LoginPage'
import App from '../src/App'
import { TenantWorkspaceProvider } from '../src/contexts/TenantWorkspaceContext'

// The root test runner uses classic JSX; Vite uses the automatic runtime.
Object.assign(globalThis, { React })

const render = (element: React.ReactNode, path = '/login') => renderToStaticMarkup(
  <MemoryRouter initialEntries={[path]}><AuthProvider><TenantWorkspaceProvider>{element}</TenantWorkspaceProvider></AuthProvider></MemoryRouter>,
)

test('login requests username and password rather than offering account impersonation', () => {
  const html = render(<LoginPage />)
  assert.match(html, /name="username"/)
  assert.match(html, /autoComplete="username"/)
  assert.match(html, /type="password"/)
  assert.match(html, /autoComplete="current-password"/)
  assert.doesNotMatch(html, /<select|Select user|Continue to VOTES/)
})

test('dashboard and administration do not render before authentication', () => {
  for (const path of ['/votes/overview', '/votes/admin/superadmins']) {
    const html = render(<App />, path)
    assert.doesNotMatch(html, /app-shell|Create licensed user|Super Admin/)
  }
})
