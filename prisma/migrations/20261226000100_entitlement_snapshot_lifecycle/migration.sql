-- The API guards read the snapshot and nothing else (contracts.md, section 9), so the
-- snapshot must also say which operations are allowed and what changes by itself later.
CREATE TYPE entitlement_lifecycle AS ENUM ('ACTIVE', 'READ_ONLY', 'ARCHIVED');

ALTER TABLE entitlement_snapshots
  ADD COLUMN lifecycle entitlement_lifecycle NOT NULL DEFAULT 'ACTIVE',
  ADD COLUMN preset_code VARCHAR(60),
  -- What applies from the end of each trial: [{"from", "modules", "flags", "quotas"}]
  ADD COLUMN schedule JSONB NOT NULL DEFAULT '[]';

ALTER TABLE entitlement_snapshots ALTER COLUMN lifecycle DROP DEFAULT;
