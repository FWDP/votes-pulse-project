BEGIN;

ALTER TABLE users ADD COLUMN IF NOT EXISTS username TEXT;

-- Intentionally fail on missing/empty email local parts or duplicate usernames.
-- An operator must resolve ambiguous accounts; never silently invent identities.
UPDATE users
SET username = lower(btrim(split_part(email, '@', 1)))
WHERE username IS NULL;

ALTER TABLE users ALTER COLUMN username SET NOT NULL;
ALTER TABLE users ADD CONSTRAINT users_username_valid
  CHECK (username = lower(btrim(username)) AND length(username) BETWEEN 1 AND 160);
CREATE UNIQUE INDEX users_username_lower_unique ON users (lower(username));

-- Browser profile and coverage are server-owned, not supplied at login.
ALTER TABLE users
  ADD COLUMN license_tier TEXT NOT NULL DEFAULT 'city-district-municipality'
    CHECK (license_tier IN ('national', 'provincial-partylist', 'city-district-municipality')),
  ADD COLUMN home_location TEXT,
  ADD COLUMN coverage_scope TEXT CHECK (coverage_scope IN ('national', 'region', 'locality', 'province')),
  ADD COLUMN coverage_value TEXT,
  ADD COLUMN coverage_code TEXT,
  ADD COLUMN province_code TEXT,
  ADD COLUMN region_code TEXT;

-- Restore known seed coverage without rerunning seed (which would reset passwords).
-- Match both immutable seed id and exact email; do not grant profiles by username.
UPDATE users AS u SET
  license_tier = p.license_tier,
  home_location = p.home_location,
  coverage_scope = p.coverage_scope,
  coverage_value = p.coverage_value,
  coverage_code = p.coverage_code,
  province_code = p.province_code,
  region_code = p.region_code
FROM (VALUES
  ('user-superadmin-local', 'superadmin@example.test', 'national', NULL, NULL, NULL, NULL, NULL, NULL),
  ('user-navotas-local', 'navotas@example.test', 'city-district-municipality', 'Navotas', 'locality', 'Navotas', '1380900000', NULL, NULL),
  ('user-cavite-local', 'cavite@example.test', 'provincial-partylist', 'Cavite', 'province', 'Cavite', '0402100000', NULL, NULL),
  ('user-lucena-local', 'lucena@example.test', 'city-district-municipality', 'Lucena City', 'locality', 'Lucena City', '0431200000', NULL, NULL),
  ('user-marilao-local', 'marilao@example.test', 'city-district-municipality', 'Marilao, Bulacan', 'locality', 'Marilao, Bulacan', '0301411000', '0301400000', NULL),
  ('user-quezon-city-local', 'quezoncity@example.test', 'city-district-municipality', 'Quezon City', 'locality', 'Quezon City', '1381300000', NULL, '1300000000')
) AS p(id, email, license_tier, home_location, coverage_scope, coverage_value, coverage_code, province_code, region_code)
WHERE u.id = p.id AND u.email = p.email;

COMMIT;
