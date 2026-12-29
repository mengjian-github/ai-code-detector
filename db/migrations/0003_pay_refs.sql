-- Payments: the customer a paid order belongs to (for the billing portal) and
-- the refund records matched by refund id.
ALTER TABLE orders ADD COLUMN customer TEXT NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS refunds (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  amount_usd REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_orders_session ON orders (session_id, created_at);
CREATE INDEX IF NOT EXISTS idx_refunds_order ON refunds (order_id);
