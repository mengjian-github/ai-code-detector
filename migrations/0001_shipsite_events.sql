-- The site's event store (Events, owner-accounts.md): POST /api/_site/events inserts
-- one row per reported event. Additive only — table and indexes, no triggers, no
-- cleanup. A 90-day cleanup would be a separate, explicitly owner-authorized migration.
CREATE TABLE IF NOT EXISTS shipsite_events (
  id TEXT PRIMARY KEY,          -- "evt_" + 16 hex
  name TEXT NOT NULL DEFAULT '',
  path TEXT NOT NULL DEFAULT '',
  props TEXT NOT NULL DEFAULT '{}',
  occurred_at TEXT NOT NULL DEFAULT '',
  sid TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_shipsite_events_occurred_at ON shipsite_events (occurred_at);
CREATE INDEX IF NOT EXISTS idx_shipsite_events_name_occurred_at ON shipsite_events (name, occurred_at);
