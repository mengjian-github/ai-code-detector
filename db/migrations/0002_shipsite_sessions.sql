-- Platform tables this site's own Worker reads and writes.
--   shipsite_sessions   written by lib/shipsite-auth.mjs, read by /api/auth/me and /api/auth/logout
--   shipsite_plans      entitlements written by fulfillStripeEvent, read by /api/auth/me
--   shipsite_payment_events  cross-path dedupe for /api/pay/webhook and /api/pay/relay
-- The first two match lib/shipsite-auth.mjs's own CREATE TABLE IF NOT EXISTS, so
-- whichever runs first produces the same shape.

CREATE TABLE IF NOT EXISTS shipsite_sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL,
  user_sub TEXT NOT NULL,
  user_email TEXT,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_shipsite_sessions_token ON shipsite_sessions (token_hash);
CREATE INDEX IF NOT EXISTS idx_shipsite_sessions_expires ON shipsite_sessions (expires_at);

CREATE TABLE IF NOT EXISTS shipsite_auth_identities (
  sub TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  user_sub TEXT NOT NULL,
  name TEXT,
  picture TEXT,
  created_at_ms INTEGER NOT NULL,
  updated_at_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_shipsites_auth_identities_email ON shipsite_auth_identities (email);

CREATE TABLE IF NOT EXISTS shipsite_plans (
  client_ref TEXT PRIMARY KEY,
  tier TEXT NOT NULL DEFAULT 'free',
  status TEXT NOT NULL DEFAULT '',
  current_period_end TEXT NOT NULL DEFAULT '',
  price_id TEXT NOT NULL DEFAULT '',
  subscription_id TEXT NOT NULL DEFAULT '',
  livemode INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT '',
  updated_at_ms INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_shipsite_plans_subscription ON shipsite_plans (subscription_id, status);

-- One row per Stripe event id, plus the order/refund/dispute it settles: the
-- same event delivered by the webhook and by the platform relay settles once.
CREATE TABLE IF NOT EXISTS shipsite_payment_events (
  event_id TEXT PRIMARY KEY,
  business_key TEXT NOT NULL DEFAULT '',
  processed_at TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_shipsite_payment_events_business ON shipsite_payment_events (business_key);

-- Facts fulfillment records about each order beyond the original schema.
ALTER TABLE orders ADD COLUMN livemode INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN price_id TEXT NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN tier_id TEXT NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN buyer_email TEXT NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN subscription_id TEXT NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN refund_amount_usd REAL NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';
