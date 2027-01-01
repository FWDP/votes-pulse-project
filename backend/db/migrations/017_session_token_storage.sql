BEGIN;

-- Preserve the credentials already held by clients while removing raw bearer
-- tokens from the active sessions table. Deploy the matching API immediately.
UPDATE sessions SET token = encode(sha256(convert_to(token, 'UTF8')), 'hex');
ALTER TABLE sessions ADD CONSTRAINT sessions_token_digest
  CHECK (token ~ '^[0-9a-f]{64}$');

COMMIT;
