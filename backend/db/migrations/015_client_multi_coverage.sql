BEGIN;

ALTER TABLE users ADD COLUMN coverage_assignments JSONB NOT NULL DEFAULT '[]'::jsonb
  CHECK (jsonb_typeof(coverage_assignments) = 'array');

-- Preserve existing single-area profiles as one-item assignments.
UPDATE users SET coverage_assignments = jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
  'id', CASE WHEN coverage_scope = 'party-list' THEN party_list_id ELSE coverage_code END,
  'label', COALESCE(coverage_value, home_location),
  'regionCode', CASE WHEN coverage_scope <> 'party-list' THEN COALESCE(region_code, left(coverage_code, 2) || '00000000') END,
  'provinceCode', province_code,
  'electionYear', election_year
)))
WHERE coverage_scope IN ('region', 'locality', 'province', 'party-list')
  AND COALESCE(party_list_id, coverage_code) IS NOT NULL;

COMMIT;
