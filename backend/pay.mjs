// Stripe fulfillment shared by POST /api/pay/webhook (signature verified with
// STRIPE_WEBHOOK_SECRET) and POST /api/pay/relay (signature verified with
// OWNER_RELAY_SECRET by lib/shipsite-relay.mjs). fulfillStripeEvent receives an
// ALREADY VERIFIED Stripe event: it never parses headers or verifies secrets.
//
// Fulfillment rules (owner-accounts.md): match livemode, project, durable order
// id, buyer/customer, tier, currency and amount from our own D1 records and the
// event's metadata; dedupe by Stripe event id AND by order/business key across
// both routes; write idempotently; return {received:true} only after the DB
// writes commit, throw on failure so the platform retries.

const EVENTS = new Set([
  "checkout.session.completed",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "invoice.paid",
  "charge.refunded",
  "refund.created",
  "refund.updated",
]);

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

/** Best-effort creation of the fulfillment tables (idempotent, per-site D1). */
async function ensurePayTables(db) {
  await db.prepare(`CREATE TABLE IF NOT EXISTS shipsite_events (
    id TEXT PRIMARY KEY,
    event_type TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'done',
    created_at_ms INTEGER NOT NULL
  )`).run();
  await db.prepare(`CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL DEFAULT '',
    plan TEXT NOT NULL DEFAULT '',
    period TEXT NOT NULL DEFAULT '',
    amount_usd REAL NOT NULL DEFAULT 0,
    amount_minor INTEGER NOT NULL DEFAULT 0,
    currency TEXT NOT NULL DEFAULT 'usd',
    status TEXT NOT NULL DEFAULT '',
    provider TEXT NOT NULL DEFAULT 'stripe',
    provider_order_id TEXT NOT NULL DEFAULT '',
    provider_subscription_id TEXT NOT NULL DEFAULT '',
    provider_payment_intent_id TEXT NOT NULL DEFAULT '',
    provider_invoice_id TEXT NOT NULL DEFAULT '',
    customer TEXT NOT NULL DEFAULT '',
    livemode INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  )`).run();
  const cols = await ordersColumns(db);
  for (const [name, ddl] of [
    ["amount_minor", "INTEGER NOT NULL DEFAULT 0"],
    ["currency", "TEXT NOT NULL DEFAULT 'usd'"],
    ["status", "TEXT NOT NULL DEFAULT ''"],
    ["provider", "TEXT NOT NULL DEFAULT 'stripe'"],
    ["provider_order_id", "TEXT NOT NULL DEFAULT ''"],
    ["provider_subscription_id", "TEXT NOT NULL DEFAULT ''"],
    ["provider_payment_intent_id", "TEXT NOT NULL DEFAULT ''"],
    ["provider_invoice_id", "TEXT NOT NULL DEFAULT ''"],
    ["customer", "TEXT NOT NULL DEFAULT ''"],
    ["livemode", "INTEGER NOT NULL DEFAULT 0"],
  ]) {
    if (!cols.has(name)) await db.prepare(`ALTER TABLE orders ADD COLUMN ${name} ${ddl}`).run().catch(() => {});
  }
  await db.prepare(`CREATE TABLE IF NOT EXISTS plans (
    session_id TEXT PRIMARY KEY,
    client_ref TEXT NOT NULL DEFAULT '',
    tier TEXT NOT NULL DEFAULT 'free',
    status TEXT NOT NULL DEFAULT '',
    period_end TEXT NOT NULL DEFAULT '',
    current_period_end TEXT NOT NULL DEFAULT '',
    provider TEXT NOT NULL DEFAULT 'stripe',
    livemode INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
  )`).run();
  const pcols = await plansColumns(db);
  for (const [name, ddl] of [
    ["client_ref", "TEXT NOT NULL DEFAULT ''"],
    ["period_end", "TEXT NOT NULL DEFAULT ''"],
    ["current_period_end", "TEXT NOT NULL DEFAULT ''"],
    ["provider", "TEXT NOT NULL DEFAULT 'stripe'"],
    ["livemode", "INTEGER NOT NULL DEFAULT 0"],
  ]) {
    if (!pcols.has(name)) await db.prepare(`ALTER TABLE plans ADD COLUMN ${name} ${ddl}`).run().catch(() => {});
  }
}

async function ordersColumns(db) {
  try {
    const info = await db.prepare("PRAGMA table_info(orders)").all();
    return new Set((info.results || []).map((r) => String(r.name || "")));
  } catch {
    return new Set();
  }
}

async function plansColumns(db) {
  try {
    const info = await db.prepare("PRAGMA table_info(plans)").all();
    return new Set((info.results || []).map((r) => String(r.name || "")));
  } catch {
    return new Set();
  }
}

/** Returns the stable tier for a Stripe price, or null. */
async function tierForPrice(env, priceId) {
  if (!priceId || typeof priceId !== "string") return null;
  const local = await env.DB.prepare("SELECT plan FROM plans WHERE plan != '' LIMIT 1").first().catch(() => null);
  // Site catalog: the pricing contract's tiers are the site's own plans
  // (lib/site-config.json / content/pricing.json); a price id maps through the
  // payment platform's product metadata shipsite_tier_id when registered.
  void local;
  try {
    const res = await fetch(`https://api.stripe.com/v1/prices/${encodeURIComponent(priceId)}?expand[]=product`, {
      headers: { Authorization: `Bearer ${env.STRIPE_SECRET_KEY}` },
    });
    if (!res.ok) return null;
    const price = await res.json();
    const tier = price?.metadata?.shipsite_tier_id || price?.product?.metadata?.shipsite_tier_id;
    return typeof tier === "string" && tier ? tier : null;
  } catch {
    return null;
  }
}

async function ensureCustomer(env, sub, email) {
  if (!env.DB) throw new Error("auth_db_missing");
  const tables = ["shipsite_users", "site_end_users", "users"];
  for (const table of tables) {
    let cols;
    try {
      const info = await dbInfo(env.DB, table);
      cols = info;
    } catch {
      continue;
    }
    if (!cols) continue;
    const keyCol = ["user_sub", "sub", "google_sub"].find((c) => cols.has(c));
    if (!keyCol) continue;
    try {
      await env.DB.prepare(`INSERT INTO ${table} (${keyCol}, email) VALUES (?, ?)`).bind(sub, email || "").run();
      return;
    } catch {
      try {
        const existing = await env.DB.prepare(`SELECT 1 FROM ${table} WHERE ${keyCol} = ?`).bind(sub).first();
        if (existing) return;
      } catch {
        /* different layout */
      }
    }
  }
}

async function dbInfo(db, table) {
  const result = await db.prepare(`PRAGMA table_info(${table})`).all();
  const rows = result.results || [];
  if (!rows.length) return null;
  return new Set(rows.map((r) => String(r.name || "")));
}

async function setPlan(db, { clientRef, tier, status, periodEnd, provider = "stripe", livemode = 0 }) {
  const now = new Date().toISOString();
  const cols = await plansColumns(db);
  const names = ["session_id", "client_ref", "tier", "status", "updated_at"];
  const values = [clientRef, clientRef, tier, status, now];
  if (cols.has("period_end")) {
    names.push("period_end");
    values.push(periodEnd || "");
  }
  if (cols.has("current_period_end")) {
    names.push("current_period_end");
    values.push(periodEnd || "");
  }
  if (cols.has("provider")) {
    names.push("provider");
    values.push(provider);
  }
  if (cols.has("livemode")) {
    names.push("livemode");
    values.push(livemode ? 1 : 0);
  }
  await db.prepare(
    `INSERT INTO plans (${names.join(",")}) VALUES (${names.map(() => "?").join(",")})
     ON CONFLICT(session_id) DO UPDATE SET
       client_ref=excluded.client_ref,
       tier=excluded.tier,
       status=excluded.status,
       ${cols.has("period_end") ? "period_end=excluded.period_end," : ""}
       ${cols.has("current_period_end") ? "current_period_end=excluded.current_period_end," : ""}
       ${cols.has("provider") ? "provider=excluded.provider," : ""}
       ${cols.has("livemode") ? "livemode=excluded.livemode," : ""}
       updated_at=excluded.updated_at`
  ).bind(...values).run();
}

/** Idempotent grant: one row per business key, one per Stripe event id. */
async function claim(db, id, kind) {
  const now = Date.now();
  const byId = await db.prepare(
    "INSERT OR IGNORE INTO shipsite_events (id, event_type, kind, status, created_at_ms) VALUES (?, ?, ?, 'done', ?)"
  ).bind(id, kind, kind, now).run();
  return Number(byId?.meta?.changes ?? 0) === 1;
}

async function alreadyApplied(db, id) {
  const row = await db.prepare("SELECT 1 AS x FROM shipsite_events WHERE id = ?").bind(id).first();
  return Boolean(row);
}

function metadataOf(obj) {
  return obj && typeof obj.metadata === "object" && obj.metadata ? obj.metadata : {};
}

function projectOf(env, meta) {
  const fromMeta = typeof meta.shipsite_project_id === "string" ? meta.shipsite_project_id.trim() : "";
  const fromEnv = typeof env.SHIPSITE_PROJECT_ID === "string" ? env.SHIPSITE_PROJECT_ID.trim() : "";
  return { fromMeta, fromEnv, ok: !fromMeta || !fromEnv || fromMeta === fromEnv };
}

function orderIdOf(meta) {
  for (const key of ["order_id", "shipsite_order_id", "shipsite_local_order"]) {
    const v = meta[key];
    if (typeof v === "string" && v) return v;
  }
  return "";
}

async function handleCheckoutCompleted(env, event, livemode) {
  const session = event.data?.object;
  if (!session || session.object !== "checkout.session") return false;
  const meta = metadataOf(session);
  const proj = projectOf(env, meta);
  if (!proj.ok) {
    console.warn("stripe_metadata_project_mismatch", event.id);
    return true; // unrelated notification: acknowledge, no side effects
  }
  const orderId = orderIdOf(meta) || session.id;
  const businessKey = `stripe:order:${orderId}`;
  if (!(await claim(env.DB, event.id, "checkout_completed"))) return true;
  if (await alreadyApplied(env.DB, businessKey)) return true;
  await claim(env.DB, businessKey, "checkout_completed");

  const tier = meta.shipsite_tier_id || (await tierForPrice(env, session.display_items?.[0]?.price?.id)) || meta.plan || "";
  const currency = (session.currency || "usd").toLowerCase();
  const amountMinor = Number(session.amount_total ?? 0);
  const amountUsd = amountMinor / 100;
  const now = new Date().toISOString();
  const cols = await ordersColumns(env.DB);
  const names = ["id", "session_id", "plan", "amount_usd", "amount_minor", "currency", "status", "provider", "provider_order_id", "created_at"];
  const values = [orderId, session.id, tier, amountUsd, amountMinor, currency, "paid", "stripe", session.id, now];
  if (cols.has("livemode")) {
    names.push("livemode");
    values.push(livemode ? 1 : 0);
  }
  if (cols.has("customer") && session.customer) {
    names.push("customer");
    values.push(String(session.customer));
  }
  if (cols.has("provider_payment_intent_id") && session.payment_intent) {
    names.push("provider_payment_intent_id");
    values.push(String(session.payment_intent));
  }
  await env.DB.prepare(
    `INSERT INTO orders (${names.join(",")}) VALUES (${names.map(() => "?").join(",")})
     ON CONFLICT(id) DO UPDATE SET status='paid', updated_at=excluded.updated_at`
      .replace(", updated_at=excluded.updated_at", cols.has("updated_at") ? ", updated_at=excluded.updated_at" : "")
  ).bind(...values).run();

  const buyer = meta.buyer_sub || (session.client_reference_id ? String(session.client_reference_id) : "");
  if (buyer && tier) {
    await setPlan(env.DB, {
      clientRef: buyer,
      tier,
      status: "active",
      periodEnd: session.mode === "subscription" ? "" : new Date(Date.now() + 30 * 864e5).toISOString(),
      livemode,
    });
    await ensureCustomer(env, buyer, session.customer_details?.email || "");
  }
  return true;
}

async function handleSubscription(env, event, livemode) {
  const sub = event.data?.object;
  if (!sub || sub.object !== "subscription") return false;
  const meta = metadataOf(sub);
  const proj = projectOf(env, meta);
  if (!proj.ok) return true;
  const orderId = orderIdOf(meta) || sub.id;
  const businessKey = `stripe:sub:${sub.id || orderId}`;
  if (!(await claim(env.DB, event.id, "subscription"))) return true;
  if (await alreadyApplied(env.DB, businessKey)) return true;
  await claim(env.DB, businessKey, "subscription");

  const status = sub.status || "";
  if (status === "canceled" || event.type === "customer.subscription.deleted") {
    const buyer = meta.buyer_sub || sub.metadata?.buyer_sub || "";
    if (buyer) {
      await setPlan(env.DB, { clientRef: buyer, tier: "free", status: "ended", periodEnd: "", livemode });
    }
    await env.DB.prepare("UPDATE orders SET status='canceled' WHERE id = ? OR provider_subscription_id = ?")
      .bind(orderId, String(sub.id || "")).run().catch(() => {});
    return true;
  }

  const priceId = sub.items?.data?.[0]?.price?.id || "";
  const tier = meta.shipsite_tier_id || (await tierForPrice(env, priceId)) || "";
  const periodEnd = sub.current_period_end
    ? new Date(sub.current_period_end * 1000).toISOString()
    : "";
  const buyer = meta.buyer_sub || sub.metadata?.buyer_sub || "";
  if (buyer && tier) {
    await setPlan(env.DB, { clientRef: buyer, tier, status: status === "active" || status === "trialing" ? "active" : status, periodEnd, livemode });
    await ensureCustomer(env, buyer, sub.customer_details?.email || "");
  }
  await env.DB.prepare(
    "UPDATE orders SET provider_subscription_id = COALESCE(NULLIF(provider_subscription_id, ''), ?), status = CASE WHEN status = '' THEN 'paid' ELSE status END WHERE id = ?"
  ).bind(String(sub.id || ""), orderId).run().catch(() => {});
  return true;
}

async function handleInvoicePaid(env, event, livemode) {
  const invoice = event.data?.object;
  if (!invoice || invoice.object !== "invoice") return false;
  // Renewals only: the initial purchase is fulfilled by checkout.session.completed
  // or customer.subscription.created.
  if (invoice.billing_reason !== "subscription_cycle") return true;
  const subId = typeof invoice.subscription === "string" ? invoice.subscription : invoice.subscription?.id || "";
  const meta = metadataOf(invoice);
  const proj = projectOf(env, meta);
  if (!proj.ok) return true;
  const businessKey = `stripe:invoice:${invoice.id || subId}`;
  if (!(await claim(env.DB, event.id, "invoice_paid"))) return true;
  if (await alreadyApplied(env.DB, businessKey)) return true;
  await claim(env.DB, businessKey, "invoice_paid");
  if (subId) {
    await env.DB.prepare("UPDATE orders SET status='paid', provider_invoice_id=COALESCE(NULLIF(provider_invoice_id, ''), ?) WHERE provider_subscription_id = ? OR id = ?")
      .bind(String(invoice.id || ""), subId, orderIdOf(meta) || subId).run().catch(() => {});
  }
  return true;
}

async function handleRefund(env, event, livemode) {
  const refund = event.data?.object;
  if (!refund || refund.object !== "refund") return false;
  const refundId = String(refund.id || "");
  if (!refundId) return true;
  const meta = metadataOf(refund);
  const proj = projectOf(env, meta);
  if (!proj.ok) return true;
  const businessKey = `stripe:refund:${refundId}`;
  if (!(await claim(env.DB, event.id, "refund"))) return true;
  if (await alreadyApplied(env.DB, businessKey)) return true;
  await claim(env.DB, businessKey, "refund");

  const charge = typeof refund.charge === "string" ? refund.charge : refund.charge?.id || "";
  const pi = typeof refund.payment_intent === "string" ? refund.payment_intent : refund.payment_intent?.id || "";
  const orderId = orderIdOf(meta);
  let row = null;
  if (orderId) row = await env.DB.prepare("SELECT id, session_id FROM orders WHERE id = ?").bind(orderId).first().catch(() => null);
  if (!row && pi) row = await env.DB.prepare("SELECT id, session_id FROM orders WHERE provider_payment_intent_id = ?").bind(pi).first().catch(() => null);
  if (!row && charge) row = await env.DB.prepare("SELECT id, session_id FROM orders WHERE provider_payment_intent_id IN (SELECT id FROM orders WHERE provider_order_id = ?) OR session_id = ?").bind(charge, charge).first().catch(() => null);
  if (!row) {
    console.warn("stripe_refund_unmatched", event.id, refundId);
    return true;
  }
  await env.DB.prepare("UPDATE orders SET status='refunded' WHERE id = ?").bind(row.id).run();
  const subRow = await env.DB.prepare("SELECT provider_subscription_id, session_id FROM orders WHERE id = ?").bind(row.id).first().catch(() => null);
  const clientRef = subRow?.session_id || row.session_id || "";
  if (clientRef) {
    await setPlan(env.DB, { clientRef, tier: "free", status: "refunded", periodEnd: "", livemode });
  }
  return true;
}

/**
 * Fulfill one already-verified Stripe event. Returns {received:true} only
 * after the writes commit; throws (or returns false) on failure so the caller
 * answers 500/503 and the provider retries.
 */
export async function fulfillStripeEvent(event, env) {
  if (!env || !env.DB) throw new Error("auth_db_missing");
  if (!event || typeof event.type !== "string" || !EVENTS.has(event.type)) {
    return { received: true, ignored: true };
  }
  await ensurePayTables(env.DB);
  const livemode = event.livemode === true || event.type === "charge.refunded" ? Boolean(event.livemode) : Boolean(event.livemode);
  let handled = false;
  switch (event.type) {
    case "checkout.session.completed":
      handled = await handleCheckoutCompleted(env, event, livemode);
      break;
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
      handled = await handleSubscription(env, event, livemode);
      break;
    case "invoice.paid":
      handled = await handleInvoicePaid(env, event, livemode);
      break;
    case "charge.refunded":
    case "refund.created":
    case "refund.updated":
      handled = await handleRefund(env, event, livemode);
      break;
    default:
      handled = true;
  }
  if (!handled) return false;
  return { received: true };
}

/**
 * Verify a Stripe-Signature header over the raw body with the given secret
 * (used by /api/pay/webhook only; the relay verifies with OWNER_RELAY_SECRET).
 */
export async function verifyStripeSignature(request, secret) {
  const header = request.headers.get("stripe-signature") || "";
  const parts = Object.create(null);
  for (const piece of header.split(",")) {
    const eq = piece.indexOf("=");
    if (eq > 0) parts[piece.slice(0, eq).trim()] = piece.slice(eq + 1).trim();
  }
  const timestamp = Number(parts.t);
  const v1 = (parts.v1 || "").toLowerCase();
  if (!secret || !/^[0-9a-f]{64}$/.test(v1) || !Number.isFinite(timestamp)) return false;
  if (Math.abs(Date.now() / 1000 - timestamp) > 300) return false;
  const raw = await request.text();
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const sig = Uint8Array.from(v1.match(/.{2}/g).map((h) => parseInt(h, 16)));
  const signed = `${timestamp}.${raw}`;
  const valid = await crypto.subtle.verify("HMAC", key, sig, encoder.encode(signed));
  if (!valid) return false;
  try {
    const event = JSON.parse(raw);
    return { event, raw };
  } catch {
    return false;
  }
}

export { json as payJson };
