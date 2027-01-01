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

## Additional hardening pass

- Web/mobile session issuance rechecks the password record, active membership and
  tenant under transaction locks after password verification. Client revocation
  cannot race a slow login and leave a valid session behind. Each user retains
  at most 20 sessions; expired sessions are cleaned up on login. Login rejects
  passwords longer than bcrypt's supported 72 UTF-8 bytes.
- Open browser sessions revalidate every 30 seconds while visible and when the
  tab regains focus. Revocation clears the browser credential and returns to
  sign-in; temporary server failures do not cause a forced sign-out.
- A report's retry identifier can return an existing report only to the same
  reporter. A conflict, including a concurrent insert, does not reveal another
  reporter's payload. Recipient details come from canonical workspace accounts.
- Public PSGC pagination uses local links instead of upstream URLs containing
  provider credentials. Provider error bodies and network details are not logged.
  Geography caches and pending requests are bounded, pagination input is limited,
  and an endlessly paginating provider falls back to the bundled reference.
- Client mutations are rate limited. Login/invitation limits honor only the
  explicitly configured Express proxy trust. Database connections have bounded
  pool size, connection wait and query execution time. Readiness checks query
  PostgreSQL instead of only checking whether a URL was configured.
- Mobile release builds require HTTPS and reject prototype login/stored prototype
  sessions. Development prototypes require explicit opt-in. Invalid/expired
  stored sessions are discarded. Native credentials remain in SecureStore;
  mobile web previews use sessionStorage and clear old AsyncStorage credentials.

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

The two TLS virtual-host templates in `deploy/apache/` now include equivalent
security headers, a 20 MB request-body limit, explicit reverse-proxy mode and an
overwritten HTTPS forwarding header. Deploy these templates on the Apache host,
run `apachectl configtest` and reload Apache there. These repository changes do
not modify the live host Apache/Nginx configuration.

Rotate the PSA PSGC API credential at the provider and update the backend secret:
the earlier pagination code could return provider URLs containing that token.
Sanitizing future responses cannot invalidate a credential in older responses
or logs. No existing provider credential is printed or rotated by this patch.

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

The second pass checked both root and mobile dependency trees using npm audit;
both reported zero advisories after updates. The mobile tree was also checked
against OSV because the npm audit endpoint intermittently reset connections.
These are point-in-time package advisory checks, not a container OS scan or a
guarantee that dependencies contain no vulnerabilities.

Mobile now uses Expo SDK 58 with its aligned React/React Native versions. A
targeted `minimatch >=11.0.8` override replaces the vulnerable version in Expo's
fingerprint tool; the app's native bundle and fingerprint generation are checked
with that override. See [Expo's upgrade guide](https://docs.expo.dev/workflow/upgrading-expo-sdk-walkthrough/).
Rebuild and reinstall an existing development client before device testing; an
older SDK 57 native binary cannot validate the upgraded app. Android JavaScript
bundle export and type/compatibility checks do not replace physical-device,
camera, location or iOS runtime tests.

Rate limits are per process; multiple replicas require a shared limiter. MFA,
attachment malware scanning, an independent mobile platform review and an
independent penetration test remain separate work. These controls are not a certification
that the application has no vulnerabilities.
