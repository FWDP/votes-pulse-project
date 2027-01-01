# Resend invitation emails

The existing SMTP invitation service supports Resend without another SDK.
Invitation creation, expiry, activation and resend behavior stay the same.

1. Add and verify your sending domain in Resend using the DNS records it provides.
2. Create a Resend API key with sending permission for that domain.
3. Set these values in `backend/.env` or your deployment secret store:

```dotenv
PUBLIC_APP_URL=https://your-app.example.com
EMAIL_FROM=invitations@your-verified-domain.example
SMTP_HOST=smtp.resend.com
SMTP_PORT=465
SMTP_SECURE=true
SMTP_REQUIRE_TLS=true
SMTP_USER=resend
SMTP_PASSWORD=replace-with-your-resend-api-key
```

Use the real browser-facing app URL and your verified sender address. `EMAIL_FROM`
accepts an email address only; the app adds the display name `VOTES`. Do not put
the key in frontend `VITE_*` settings, commit it, or share it in chat.

For local testing, `PUBLIC_APP_URL=http://votes-pulse.local` is supported, as are
`http://votes-pulse.localhost`, `http://votes.local`, localhost and loopback IPs.
Map the project's local hostname to loopback on the computer opening the link.
Local invitation links work only where that local app is reachable; use the
public HTTPS app URL for real client onboarding. Other HTTP domains are rejected.

Recreate the API container to load the changed environment:

```sh
docker compose up -d --no-deps --force-recreate api
```

An ordinary container restart does not load updated Compose environment values.
After configuration, open Administration → Clients and select email invitation.
Send an invitation to a mailbox you control, check its activation link and the
Resend email log, then verify account activation and login. An app status of
`sent` means the SMTP provider accepted the message; it does not confirm inbox
delivery. Failed invitations can be retried through the existing resend action.

Do not use Resend's onboarding test sender for real client invitations; use your
verified domain. Configuration validation checks that the required settings are
present; credentials and domain verification are confirmed when Resend accepts a
message. Without these settings, email invitations remain unavailable and manual
account setup stays available.

Provider reference: https://resend.com/docs/send-with-smtp
