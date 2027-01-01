BEGIN;

CREATE UNIQUE INDEX users_email_lower_unique ON users (lower(email));

ALTER TABLE users DROP CONSTRAINT users_coverage_scope_check;
ALTER TABLE users ADD CONSTRAINT users_coverage_scope_check
  CHECK (coverage_scope IN ('national', 'region', 'locality', 'province', 'party-list'));
ALTER TABLE users ADD COLUMN party_list_id TEXT;
ALTER TABLE users ADD COLUMN election_year INTEGER;
ALTER TABLE users ADD CONSTRAINT users_party_list_coverage_check
  CHECK (coverage_scope IS DISTINCT FROM 'party-list' OR
    (party_list_id IS NOT NULL AND election_year IS NOT NULL AND coverage_code IS NULL));

CREATE TABLE clients (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL UNIQUE REFERENCES tenants(id),
  workspace_id TEXT NOT NULL UNIQUE REFERENCES workspaces(id),
  user_id TEXT NOT NULL UNIQUE REFERENCES users(id),
  coverage_kind TEXT NOT NULL CHECK (coverage_kind IN ('region', 'locality', 'party-list')),
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMIT;
