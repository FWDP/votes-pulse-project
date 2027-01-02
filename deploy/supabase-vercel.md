# Vercel + external PostgreSQL + Supabase Storage deployment

The frontend and Express API run in one Vercel project. An external PostgreSQL server stores application data. Supabase provides a **private** Storage bucket through its S3-compatible endpoint. Existing application accounts, roles, workspace checks, and sessions remain in use; Supabase Auth is not required.

## External PostgreSQL setup

Prepare a dedicated PostgreSQL database and credentials with access to the app schema. The database must be reachable from Vercel over verified TLS; a localhost or Docker-only address will not work from Vercel. Use your provider's serverless-compatible pooled endpoint for API traffic when available. Use a direct or session connection for migrations and restores. Configure connection capacity for multiple function instances; each instance can open up to three database connections. Store the URL only in the server-side `DATABASE_URL` environment variable.

## Supabase Storage setup

Use a dedicated project for this app. Create a private bucket named `report-attachments`; allow the app's supported attachment types and a maximum object size of 15 MiB. Generate S3 access credentials in Storage settings and copy the endpoint and region shown there. These credentials bypass Storage RLS and must stay server-side. Do not make the bucket public or grant anonymous writes.

The app does not store its tables in Supabase. Its API connects directly to the external PostgreSQL database and applies existing application authorization. Migration 019 is a compatibility guard for databases with Supabase roles; it has no effect when those roles are absent. Never expose database credentials or S3 credentials through `VITE_*` variables.

## Vercel settings

Import the repository with its root as the project directory and Vite as the framework. `vercel.json` configures the build, SPA routes, Express function, packaged boundary datasets, security headers, and cache policy. Use a supported Node runtime compatible with the project's dependencies (Node 24).

Copy the keys from [supabase-vercel.env.example](./supabase-vercel.env.example) into the appropriate Vercel environment. `DATABASE_URL` points to your external PostgreSQL database, using the exact hostname, port, database, and username from your provider. URL-encode the password. Prefer a serverless-compatible pooled endpoint for runtime traffic and require verified TLS. If your provider requires a custom CA, trust that certificate through `NODE_EXTRA_CA_CERTS` and package it with the function; never disable certificate verification.

`VITE_UPLOAD_ORIGIN` is the HTTPS origin of the direct Storage hostname, without `/storage/v1/s3`. Rebuild after changing this value because it becomes part of the browser CSP. `VITE_API_BASE_URL` stays empty for same-origin `/api` requests. `PUBLIC_APP_URL` is the browser-facing URL used in email invitations. Configure the existing Resend SMTP sender and credentials as before.

Use separate PostgreSQL databases and Supabase projects/buckets for Preview and Production. Do not connect untrusted preview code to production data or credentials. Local Docker continues to use disk uploads unless `UPLOAD_STORAGE=s3` is explicitly configured.

## Move existing data

1. Schedule a write freeze and back up both PostgreSQL and `backend/uploads`. Keep the old deployment and backups available for rollback.
2. If moving databases, restore the app's public schema and data into the dedicated external PostgreSQL database, preserving the `migrations` table. If keeping the existing database, back it up and apply the pending migrations in place. Do not restore system roles. Use PostgreSQL dump/restore tooling compatible with both database versions and review ownership/privilege differences.
3. From a trusted workstation or the old host, set `DATABASE_URL` to the target **direct connection or session pooler** URL using your provider's port, then run `npm run db:migrate`. Do not use the transaction pooler for restore/migration operations. Do not seed a restored production database. Preserving the migration ledger prevents session digests from being hashed again by migration 017.
4. With the restored target DB, S3 environment settings, and old local upload files available, run `npm run uploads:migrate` for a dry run, then `npm run uploads:migrate -- --apply`. The utility validates each report-referenced file, identifies its original owner, hashes it, and creates a private object plus its ownership record. It is repeatable and never deletes local files or changes report URLs. Resolve every reported failure before cutover. Unreferenced local files are not migrated; retain them in the backup. If a file is referenced only by another reporter, ownership must be resolved manually rather than guessed.
5. Deploy the configured Vercel project. Migrations are an explicit release step, not a function startup action. Check `/api/readiness` returns 200. Readiness verifies DB connectivity and storage configuration; it does not prove remote bucket access.
6. Validate real login, workspace isolation, invitations, upload of a PDF/image larger than 4.5 MB, authenticated download, invalid file rejection, and NCR/NIR multi-area maps on both Overview and Location. Verify database credentials are absent from the frontend build. Confirm browser direct PUT requests succeed with the production origin and bucket settings.
7. Switch the production domain after validation. Keep the old deployment read-only. Once writes resume on the new deployment, rollback requires reconciling new database records and objects, not merely changing DNS.

## Storage lifecycle and limits

Uploads use short-lived signed PUT URLs into `staging/`. The API checks actual size, file signature, and SHA-256, then conditionally copies the validated version into a unique attachment key. Downloads remain authenticated API streams; storage keys and credentials are never public attachment URLs. Direct PUTs avoid Vercel's request body limit. Signature checks do not replace malware scanning.

Run `npm run uploads:cleanup` daily from a trusted scheduled runner with the target DB and S3 environment settings. Each invocation removes up to 500 expired unfinished uploads; repeat until drained after a large backlog. It does not remove published attachments. Retain database backups and object backups together; neither alone contains the complete report archive.

No hosted project, bucket, environment variables, data migration, or production deployment is created automatically by these repository changes. Remote verification needs the actual external PostgreSQL, Supabase Storage, and Vercel configuration.

References: [Supabase S3 authentication](https://supabase.com/docs/guides/storage/s3/authentication), [S3 compatibility](https://supabase.com/docs/guides/storage/s3/compatibility), [PostgreSQL connections](https://supabase.com/docs/guides/database/connecting-to-postgres), [Vercel limits](https://vercel.com/docs/functions/limitations).
