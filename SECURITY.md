# Security hardening

The web app and API enforce authenticated sessions, active tenant membership,
workspace access, and server-owned coverage assignments. Client dashboards use
explicitly labelled simulations for assigned areas until scoped live data
connectors are available; they must not fall back to national live metrics.

## Controls

- Production rejects prototype authentication. Database logins verify passwords
  and active membership; development prototype access requires explicit settings.
- Session bearer credentials are stored as SHA-256 digests. Session listings never
  return reusable credentials. Protected responses disable caching.
- Report access uses stable account identities and tenant/workspace scope.
  Downloads require authentication and access to the uploader scope or report.
- Uploads have request, file-count, size, extension, MIME and signature checks,
  random filenames, symlink rejection, and cleanup after rejection. Downloads
  are attachments. These checks do not provide malware scanning.
- API limits, bounded login/upload rate limits, safe error responses, CORS,
  security headers and a frontend Content Security Policy reduce exposure.
- The API container runs as a non-root user, with a read-only root filesystem,
  dropped capabilities and no privilege escalation. Only uploads and temporary
  storage are writable. Secrets and development tools are excluded from its image.
- Seeding requires an explicit password; it is not part of ordinary deployment.

## Deployment

Migration `017_session_token_storage.sql` converts existing sessions while
preserving the original credentials held by browsers and mobile clients. Apply
it once through `npm run db:migrate`, then immediately activate the matching API.
An older API cannot authenticate the migrated sessions. Do not independently
re-run the SQL or roll back the API without a session migration plan.

Use HTTPS at the reverse proxy. The supplied Nginx templates reference
`/etc/nginx/snippets/votes-security-headers.conf`: install
`deploy/votes-security-headers.conf` there, validate with `nginx -t`, and reload
Nginx when deploying those templates. Repository templates do not change the
host Nginx configuration automatically. The built frontend includes a CSP meta
tag; frame protection requires the HTTP headers. If using a separate API origin,
configure `VITE_API_BASE_URL` and adjust the Nginx CSP `connect-src` accordingly.

Keep API access on loopback behind the proxy. Trust only the configured proxy;
use a least-privileged database runtime role and a separate migration role.
Configure SMTP credentials through environment secrets before sending client
invitations. Avoid retaining old images containing previously copied secrets;
rotate any credentials distributed in those artifacts.

## Verification and limits

Run `npm run test:release`, `npm run test:maps`, and `npm run test:elections`.
`npm run test:security` covers authentication bypasses, coverage authorization,
upload spoofing, attachment isolation, malformed requests and rate limits.
Database tests use temporary schemas when `CLIENTS_TEST_DATABASE_URL` is supplied.
Invitation tests use a local fake SMTP server.

The updated root lockfile was checked against OSV: 319 unique package versions,
no reported advisories at the time of this pass. The npm audit endpoint was
unavailable, so this is not an npm audit result. This check excludes the separate
mobile lockfile and container OS packages; repeat dependency checks regularly.

Rate limits are per process; multiple replicas require a shared limiter. MFA,
attachment malware scanning, mobile platform review and an independent
penetration test remain separate work. These controls are not a certification
that the application has no vulnerabilities.
