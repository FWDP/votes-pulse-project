# Superadmin client management

In Administration → Clients, each onboarded client has **Edit coverage** and
**Deactivate** / **Reactivate** actions. Coverage editing preselects the current
assignments and supports multiple regions, cities/municipalities or party-list
organizations. Switching type clears the draft's previous selections. Changes
are saved only when submitted; Cancel leaves the account unchanged.

The API restricts both updates to validated Superadmin browser sessions:

- `PATCH /api/admin/clients/:clientId/coverage` accepts the same coverage fields
  as onboarding, without account credentials. The server resolves canonical
  geography or party-list records, updates all coverage profile fields and
  revokes the client's sessions. The client signs in again for the new scope.
- `PATCH /api/admin/clients/:clientId/status` accepts
  `{"status":"inactive"}` or `{"status":"active"}`. Deactivation disables the
  client tenant, revokes its members' sessions and revokes pending invitations.
  It preserves the workspace and data. Reactivation restores workspace access
  but does not restore revoked sessions or bypass pending account activation.

Reactivated clients with pending invitations need a fresh invitation through
**Resend invitation**. Previously accepted accounts can sign in with their
existing password. Existing rate limits on invitation resends still apply.
Other client workspaces and account credentials are unchanged.

These controls use the existing tenant status and user coverage schema; no new
migration is required. Run `npm run test:clients`, `npm run test:invitations`,
and `npm run type-check`. Supply `CLIENTS_TEST_DATABASE_URL` to run the temporary
schema tests that verify session revocation, coverage transitions, isolation,
and invitation revocation against PostgreSQL. SMTP tests use a local fake server.
