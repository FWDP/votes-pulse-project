BEGIN;
CREATE TABLE report_uploads (
  filename TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  original_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  expected_size INTEGER NOT NULL CHECK(expected_size > 0 AND expected_size <= 15728640),
  staging_key TEXT NOT NULL UNIQUE,
  object_key TEXT UNIQUE,
  sha256 TEXT,
  state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','ready','rejected')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  CHECK(state <> 'ready' OR (object_key IS NOT NULL AND sha256 IS NOT NULL))
);
CREATE INDEX report_uploads_owner ON report_uploads(tenant_id,workspace_id,user_id);
CREATE TABLE api_rate_limits (
  bucket TEXT PRIMARY KEY,
  hits INTEGER NOT NULL,
  reset_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX api_rate_limits_expiry ON api_rate_limits(reset_at);
COMMIT;
