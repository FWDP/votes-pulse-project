<div align="center">
  <img src="public/favicon.svg" alt="VOTES logo" width="84" height="84" />

  # VOTES

  **Local and regional public-opinion intelligence for the Philippines.**

  [Platform](#-platform) · [Run VOTES](#-run-votes) · [Geography and data](#-geography-and-data-model) · [Tests](#-test-and-validate)

  ![React](https://img.shields.io/badge/React-19-149ECA?logo=react&logoColor=white)
  ![TypeScript](https://img.shields.io/badge/TypeScript-6-3178C6?logo=typescript&logoColor=white)
  ![Vite](https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white)
  ![Expo](https://img.shields.io/badge/Expo-Field_Reports-000020?logo=expo&logoColor=white)
</div>

> [!IMPORTANT]
> VOTES is a working prototype. Most dashboard values remain illustrative until a view identifies an integrated source and version. No open-source license has been selected yet.

---

## 🗳️ Platform

VOTES brings community field reports, surveys, historical elections, and social-listening data into a geographic-intelligence prototype for local and regional decision support in the Philippines.

| Experience | Current state |
| --- | --- |
| **Dashboard** | Multi-workspace prototype for local sentiment, issues, timelines, and election context |
| **Field Reports** | Expo client with connected and offline capture, evidence, synchronization, and retry workflows |
| **Administration** | Authenticated review, audit, sessions, roles, and superadmin workflows |

PostgreSQL is the operational source of truth. Raw reports, identities, coordinates, attachments, and tenant data stay off-chain and off public endpoints.

## 🌍 Geography and Data Model

Administrative and electoral geography are intentionally modeled as separate hierarchies:

| Mode | Hierarchy |
| --- | --- |
| Administrative | Country → region → province/HUC → city or municipality → barangay |
| Electoral | Election cycle → congressional district → member localities/barangays |

Every geographic record should carry stable IDs, official codes, effective dates, a source version, and boundary provenance. The next data milestone is broader integration with the PSA Philippine Standard Geographic Code (PSGC), followed by a separately versioned congressional-district mapping.

The implementation-ready ingestion and source policy is in [`docs/data-sources.md`](docs/data-sources.md). Prefer official APIs, bulk downloads, and publisher-provided feeds. Public visibility alone does not authorize scraping; every connector requires terms, robots, licensing, privacy, and retention review.

## 🛠️ Tech Stack

| Layer | Technologies |
| --- | --- |
| Web | React 19, TypeScript, Vite, React Router, Recharts, Tailwind CSS (build-time) |
| API | Node.js, Express, PostgreSQL |
| Mobile | Expo and React Native |
| Operations | Docker Compose, nginx, systemd, GitHub Actions |

## 🚀 Run VOTES

### Prerequisites

- Node.js 22 (recommended) and npm
- PostgreSQL when using database-backed workflows

### 1. Install and start the web workspace

From the repository root:

```bash
npm install
npm run dev
```

The Vite client runs on `http://localhost:5173`, and the API runs on `http://localhost:8787`. Vite proxies `/api` requests to the local API.

Web sign-in uses a username and password; selecting an account is no longer sufficient to authenticate. For local development without PostgreSQL, set `WEB_DEV_PASSWORD` in the API process environment before starting the app. There is no default web password. The development usernames are `superadmin`, `navotas`, `cavite`, `lucena`, `marilao`, and `quezoncity`. This fixed-account development mode is disabled in production.

For PostgreSQL-backed sign-in, run `npm run db:migrate` to add unique usernames to existing accounts (initially the part of each email before `@`). Existing password hashes are preserved. Login requires an active user and membership and always validates the stored bcrypt hash, regardless of mobile prototype settings. Resolve duplicate email prefixes before applying the username migration. Use `npm run db:seed` only when intentionally provisioning demo accounts; it resets seeded account passwords using `SEED_PASSWORD` (the existing demo fallback is `password`). Do not use demo passwords in production.

Sessions are restored from a server-validated token in tab-scoped session storage. Passwords and account privileges are not stored in browser storage. Signing out revokes the server session. The former browser-only account creation and password-free user-switching controls have been removed; additional accounts must be provisioned on the server.

To use an API hosted elsewhere, create `.env` in the repository root and set:

```dotenv
VITE_API_BASE_URL=https://your-api.example.com
```

### 2. Configure optional data services

Copy the backend environment template:

```bash
cp backend/.env.example backend/.env
```

Add the services required for the workflow you are exercising. For PSGC integration, for example:

```dotenv
PSA_PSGC_TOKEN=your-token
PSA_PSGC_VERSION=Q2_2024
```

For a PostgreSQL-backed environment, configure `DATABASE_URL`, then apply migrations before starting the API:

```bash
npm run db:migrate
```

### 3. Start the Field Reports app

```bash
npm --prefix mobile install
npm run mobile:start
```

Without `EXPO_PUBLIC_API_BASE_URL`, the app uses local prototype persistence. Set the variable to an API address reachable by the device to enable authenticated synchronization with the web review queue. See the [mobile guide](mobile/README.md) for device networking, authentication, EAS builds, and privacy notes.

## 🐳 Run the API with Docker

### Client onboarding

Superadmins can open **Admin → Clients** (`/votes/admin/clients`) to create a
client organization, its workspace, and its first administrator login.
Choose regional, city/municipality, or party-list coverage and select one or
more options using the searchable checklist. Cities and municipalities can
span regions; changing the region filter preserves existing selections.
Clients with multiple assignments open with all selections combined and can
narrow to one assigned selection using **Assigned coverage**. Regional and local
accounts remain limited to their assigned areas; party-list accounts use
national geography with their assigned organizations and election year. Party-list
options currently come from the 2025 election dataset.

When SMTP delivery is configured, **Email invitation** is the default setup
method. The client receives a one-time activation link valid for 72 hours and
sets their own password. Invited accounts cannot sign in until activation.
The Clients table shows delivery and activation status and offers **Resend
invitation**; resending invalidates the previous link and has a one-minute
cooldown. If SMTP delivery fails, the client remains pending and the UI reports
the failure rather than claiming the invitation was sent.

**Manual setup** remains available. Set an initial password of at least 12
characters (maximum 72 UTF-8 bytes), confirm it, and share it through your agreed
secure channel. Passwords are hashed on the server and are never emailed or
returned by the onboarding API. Dashboard sentiment retains its existing
simulation/source behavior; onboarding configures accounts and coverage.
Combined dashboards currently aggregate per-selection simulations, with weighted
sentiment percentages. They do not claim a live combined source feed or a
deduplicated contributor count. Combined geographic maps use the existing
version-pinned boundary snapshots and report missing geometry rather than
silently omitting an assigned area.

Apply database migrations before using onboarding:

```bash
npm run db:migrate
```

`npm run test:clients` runs coverage validation and authorization tests. For a
full persistence/login test, set `CLIENTS_TEST_DATABASE_URL` to a PostgreSQL
database whose user can create schemas. The test creates and removes a unique
temporary schema and does not alter existing client tables.

### Invitation email configuration

Set these values in `backend/.env` using your chosen SMTP provider, then restart
the API container. `PUBLIC_APP_URL` is the browser-facing application origin,
not the API address. Use HTTPS except for localhost development.

```dotenv
PUBLIC_APP_URL=https://your-votes-domain.example
EMAIL_FROM=invitations@your-domain.example
SMTP_HOST=smtp.your-provider.example
SMTP_PORT=587
SMTP_SECURE=false
SMTP_REQUIRE_TLS=true
SMTP_USER=your-smtp-username
SMTP_PASSWORD=your-smtp-password
```

For implicit TLS on port 465, set `SMTP_SECURE=true`. See the
[Nodemailer SMTP documentation](https://nodemailer.com/smtp) for provider
connection options. The sender must be permitted by your provider. SMTP
acceptance is recorded as sent; inbox placement and later bounces depend on
the provider. The app does not currently process delivery webhooks.

Without valid mail configuration, email invitations are disabled and manual
setup remains usable. Activation credentials are stored only as digests;
invitation URLs carry the token in the fragment and acceptance uses a POST
body, keeping it out of server request URLs. Acceptance is atomic and a
successful link cannot be reused.

`npm run test:invitations` tests configuration, validation and public endpoints.
With `CLIENTS_TEST_DATABASE_URL` configured, it also exercises creation,
delivery, expiry, resending, concurrent acceptance, and SMTP failure against a
local fake SMTP server and a temporary PostgreSQL schema. No external emails
are sent by the test suite.

### Start the local API

After creating `backend/.env`, build and start the API:

```bash
docker compose up --build -d api
```

Compose runs the idempotent database migration service before the API.

Verify the service:

```bash
docker compose ps
curl http://127.0.0.1:8787/api/health
curl http://127.0.0.1:8787/api/geography/regions
```

On Linux, the API service uses host networking so a `DATABASE_URL` containing `localhost:5432` can connect to PostgreSQL on the host. PostgreSQL remains bound to loopback. Local Compose enables the prototype mobile account explicitly; do not enable `MOBILE_AUTH_PROTOTYPE_ONLY` in a public or production deployment.

```bash
docker compose logs -f api
docker compose down
```

## 🧪 Test and Validate

Run the complete release gate:

```bash
npm run test:release
```

Or run focused checks:

```bash
npm run type-check
npm run mobile:type-check
npm run test:reports
npm run test:auth
npm run test:elections
npm run test:maps
npm run build
```

The GitHub Actions CI workflow repeats the report, auth, type, and web-build checks for relevant pull requests and pushes.

## 📦 Repository Map

```text
.
├── frontend/          # React web application for VOTES
├── backend/           # Express API, PostgreSQL access, and scripts
├── mobile/            # Expo Field Reports client
├── shared/            # Contracts shared by web, API, and mobile
├── data/              # Versioned and cached geography/election inputs
├── docs/              # Data and cost documentation
├── deploy/            # nginx and systemd deployment configuration
└── compose.yaml       # Local API/database workflow
```

## 📚 Documentation

- [Field Reports mobile](mobile/README.md) — offline/connected behavior, API boundary, builds, and privacy notes.
- [Data sources](docs/data-sources.md) — acquisition, licensing, provenance, normalization, and refresh policy.
- [Backend cost estimate](docs/backend-cost-estimate.md) — infrastructure assumptions and estimates.

## ⚠️ Prototype Boundaries

- Most dashboard values remain illustrative until a view identifies an integrated source and version.
- Geographic records and congressional mappings are still being expanded and versioned.
- Field reports may contain sensitive attachments, coordinates, or statements and require an approved purpose, consent, access, encryption, upload-limit, and retention policy before production use.
- Production key management, security audit, and operational service guarantees remain out of scope for the prototype.

## 🤝 Contributing

VOTES changes should preserve the separation between administrative and electoral geography. Add tests beside changed behavior and run the relevant focused checks or the full release gate before opening a pull request:

```bash
npm run test:release
```

Include screenshots for visible interface changes and update the corresponding document when changing data provenance, environment configuration, or deployment controls.

## Vercel, external PostgreSQL, and Supabase Storage

See [the deployment and migration guide](deploy/supabase-vercel.md) for external PostgreSQL, private file storage, environment settings, and cutover validation.
