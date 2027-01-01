import assert from 'node:assert/strict'
import test from 'node:test'
import { mobilePrototypeAllowed, usableStoredMobileSession, validateMobileApiUrl } from '../../shared/mobileSecurity'

test('mobile release API URLs require HTTPS and cannot embed credentials or redirect parameters', () => {
  assert.equal(validateMobileApiUrl('https://api.example.test/', false), 'https://api.example.test')
  assert.equal(validateMobileApiUrl('http://192.168.1.20:8787', true), 'http://192.168.1.20:8787')
  for (const url of ['http://192.168.1.20:8787', 'https://user:password@example.test', 'https://example.test?token=secret', 'https://example.test#redirect', 'javascript:alert(1)', '/api']) {
    assert.throws(() => validateMobileApiUrl(url, false))
  }
})

test('prototype sessions require development plus explicit opt-in and malformed expiry is rejected', () => {
  assert.equal(mobilePrototypeAllowed(false, 'true'), false)
  assert.equal(mobilePrototypeAllowed(true, undefined), false)
  assert.equal(mobilePrototypeAllowed(true, 'true'), true)
  const session = { token: 'mobile-test-token', mode: 'connected', expiresAt: '2099-01-01T00:00:00Z', user: { id: 'user', tenantId: 'tenant', workspaceId: 'workspace' } }
  assert.equal(usableStoredMobileSession(session, false), true)
  for (const expiresAt of ['invalid-date', '', '2000-01-01T00:00:00Z']) assert.equal(usableStoredMobileSession({ ...session, expiresAt }, false), false)
  const prototype = { ...session, token: 'prototype-mobile-session', mode: 'prototype' }
  assert.equal(usableStoredMobileSession(prototype, false), false)
  assert.equal(usableStoredMobileSession(prototype, true), true)
  assert.equal(usableStoredMobileSession({ ...session, token: 'dev-mobile-example' }, false), false)
  assert.equal(usableStoredMobileSession({ ...session, token: 'dev-mobile-example' }, true), true)
})
