-- Fulfillment columns and tables for shared Stripe fulfillment (backend/fulfill.mjs).
ALTER TABLE orders ADD COLUMN project_id TEXT NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN buyer_sub TEXT NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN buyer_email TEXT NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN refund_status TEXT NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN refunded_at TEXT;
ALTER TABLE orders ADD COLUMN livemode INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN payment_intent TEXT NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS shipsite_subscriptions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL DEFAULT '',
  provider TEXT NOT NULL DEFAULT 'stripe',
  provider_subscription_id TEXT NOT NULL DEFAULT '',
  buyer_sub TEXT NOT NULL DEFAULT '',
  buyer_email TEXT NOT NULL DEFAULT '',
  tier TEXT NOT NULL DEFAULT '',
  period TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT '',
  price_id TEXT NOT NULL DEFAULT '',
  currency TEXT NOT NULL DEFAULT 'usd',
  amount_usd REAL NOT NULL DEFAULT 0,
  livemode INTEGER NOT NULL DEFAULT 0,
  current_period_end TEXT NOT NULL DEFAULT '',
  cancel_at_period_end INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_subs_buyer ON shipsite_subscriptions (buyer_sub, buyer_email, status);
CREATE TABLE IF NOT EXISTS shipsite_fulfilled_events (
  event_id TEXT PRIMARY KEY,
  provider TEXT NOT NULL DEFAULT 'stripe',
  provider_order_id TEXT NOT NULL DEFAULT '',
  mode TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS shipsite_fulfill_effects (
  effect_key TEXT PRIMARY KEY,
  provider TEXT NOT NULL DEFAULT 'stripe',
  provider_order_id TEXT NOT NULL DEFAULT '',
  event_id TEXT NOT NULL DEFAULT '',
  mode TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_fulfill_effects_order ON shipsite_fulfill_effects (provider, provider_order_id, effect_key);
