-- Additive: the site's first-party event record (owner-accounts.md "Events").
-- Table and indexes only. No deletion trigger, no cleanup, no foreign keys:
-- a separate, explicitly authorized job owns retention (e.g. a 90-day cleanup),
-- never an event insert.
CREATE TABLE IF NOT EXISTS shipsite_events (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  path TEXT NOT NULL DEFAULT '',
  props TEXT NOT NULL DEFAULT '{}',
  occurred_at TEXT NOT NULL,
  sid TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_events_occurred ON shipsite_events (occurred_at);
CREATE INDEX IF NOT EXISTS idx_events_name_occurred ON shipsite_events (name, occurred_at);
CREATE INDEX IF NOT EXISTS idx_events_sid ON shipsite_events (sid);
