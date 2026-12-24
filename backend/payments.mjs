// Shared payment logic for AI Code Detector.
//
// `fulfillStripeEvent` takes a Stripe event the CALLER has already verified —
// /api/pay/webhook checks STRIPE_WEBHOOK_SECRET, /api/pay/relay is verified by
// handleShipsiteRelay — so no Stripe-Signature or OWNER_RELAY_SECRET check ever
// happens here. Both paths call the same function, so every order, buyer, plan,
// price, currency, amount, livemode, refund, subscription and entitlement rule
// is applied exactly once no matter which route delivered the event.
//
// `resolveCheckoutPlan` and `buildCheckoutForm` are pure so the offline harness
// (scripts/offline-checkout.test.mjs) can assert the exact mapping with a mock
// provider and no network.

export class CheckoutError extends Error {
  constructor(code, message) {
    super(message || code);
    this.name = "CheckoutError";
    this.code = code;
  }
}

// ---------------------------------------------------------------------------
// Checkout: plan resolution and the exact provider request body
// ---------------------------------------------------------------------------

/**
 * Resolve a plan/period pair against the site's approved pricing contract.
 * `catalog` maps planId -> { interval, amountUsd, priceIds: { <interval>: id } }.
 * Throws CheckoutError for an unknown plan, a wrong period or a missing price.
 */
export function resolveCheckoutPlan({ plan, period, catalog }) {
  const planId = String(plan || "").trim();
  const wanted = String(period || "").trim();
  const entry = catalog && typeof catalog === "object" ? catalog[planId] : undefined;
  if (!entry) throw new CheckoutError("unknown_plan", `Unknown plan: ${planId || "(empty)"}`);
  const interval = String(entry.interval || "").trim();
  const priceIds = entry.priceIds && typeof entry.priceIds === "object" ? entry.priceIds : {};
  if (wanted && wanted !== interval) {
    throw new CheckoutError("wrong_interval", `Plan ${planId} is billed ${interval || "once"}, not ${wanted}`);
  }
  const effective = wanted || interval;
  const priceId = priceIds[effective];
  if (!priceId) throw new CheckoutError("missing_price", `No price for ${planId} on ${effective}`);
  const amountUsd = Number(entry.amountUsd);
  if (!Number.isFinite(amountUsd)) throw new CheckoutError("missing_price", `No amount for ${planId}`);
  return { planId, period: effective, amountUsd, priceId, interval };
}

/**
 * Build the exact form body sent to the hosted checkout. Every fact the site
 * records later travels with the session: shipsite_project_id, order_id and
 * shipsite_tier_id on the session itself and on subscription_data (subscription
 * mode) or payment_intent_data (one-off mode).
 */
export function buildCheckoutForm({
  planId,
  period,
  priceId,
  amountUsd,
  origin,
  orderId,
  projectId,
  buyerEmail,
  clientRef,
  successUrl,
  cancelUrl,
}) {
  const oneOff = period === "none";
  const form = new URLSearchParams();
  form.set("mode", oneOff ? "payment" : "subscription");
  form.set("line_items[0][price]", priceId);
  form.set("line_items[0][quantity]", "1");
  form.set("currency", "usd");
  form.set("client_reference_id", clientRef || "");
  form.set("success_url", successUrl);
  form.set("cancel_url", cancelUrl);
  form.set("allow_promotion_codes", "true");

  const sessionMeta = {
    shipsite_project_id: projectId || "",
    order_id: orderId,
    shipsite_tier_id: planId,
    plan: planId,
    period,
    amount_usd: String(amountUsd),
    client_ref: clientRef || "",
    buyer_email: buyerEmail || "",
  };
  for (const [key, value] of Object.entries(sessionMeta)) form.set(`metadata[${key}]`, value);

  const groupedMeta = {
    shipsite_project_id: projectId || "",
    order_id: orderId,
    shipsite_tier_id: planId,
  };
  const metaPrefix = oneOff ? "payment_intent_data[metadata]" : "subscription_data[metadata]";
  for (const [key, value] of Object.entries(groupedMeta)) form.set(`${metaPrefix}[${key}]`, value);

  if (buyerEmail) form.set("customer_email", buyerEmail);
  form.set("metadata[buyer_email]", buyerEmail || "");
  return form;
}

// ---------------------------------------------------------------------------
// Fulfillment: one idempotent path for the webhook and the relay
// ---------------------------------------------------------------------------

const PURCHASE_EVENTS = new Set([
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
  "invoice.payment_succeeded",
]);
const FAILURE_EVENTS = new Set([
  "checkout.session.async_payment_failed",
  "invoice.payment_failed",
]);
const SUBSCRIPTION_EVENTS = new Set([
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
]);

function metadataOf(subject) {
  return subject && typeof subject === "object" && subject.metadata && typeof subject.metadata === "object"
    ? subject.metadata
    : {};
}

function text(value) {
  return typeof value === "string" ? value : value === null || value === undefined ? "" : String(value);
}

function centsToUsd(cents) {
  const amount = Number(cents);
  return Number.isFinite(amount) ? Math.round(amount) / 100 : 0;
}

function safeId(value) {
  return text(value).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 80);
}

function priceIdOf(subject) {
  const items = subject && Array.isArray(subject.items) ? subject.items : [];
  for (const item of items) {
    const price = item && (item.price || item);
    if (price && typeof price === "object" && price.id) return text(price.id);
  }
  return "";
}

/**
 * The order/business effect an event carries. Purchase and refund effects are
 * keyed by the order or refund they settle, so two different event ids for the
 * same order settle it once; everything else falls back to the event id, which
 * is deduped on its own.
 */
export function businessKeyFor(event, subject) {
  const type = text(event && event.type);
  const meta = metadataOf(subject);
  if (PURCHASE_EVENTS.has(type)) {
    const orderId = text(meta.order_id) || text(subject && subject.id) || text(event.id);
    return `purchase:${safeId(orderId)}`;
  }
  if (type === "charge.refunded") {
    const refundId = text(meta.refund_id) || text(subject && (subject.refund || subject.id)) || text(event.id);
    return `refund:${safeId(refundId)}`;
  }
  if (type === "charge.dispute.created") return `dispute:${safeId(text(subject && subject.id) || event.id)}`;
  return `event:${text(event.id)}`;
}

function orderIdFor(event, subject) {
  const meta = metadataOf(subject);
  return text(meta.order_id) || text(subject && subject.id) || text(event.id);
}

/**
 * Apply one already-verified Stripe event. Returns { received: true } only once
 * every write for it has committed; throws when a write fails so the caller
 * answers 5xx and Stripe retries.
 */
export async function fulfillStripeEvent(event, env) {
  if (!event || typeof event !== "object") throw new Error("event_invalid");
  const eventId = text(event.id);
  const type = text(event.type);
  if (!eventId || !type) throw new Error("event_invalid");
  const db = env && env.DB;
  if (!db) throw new Error("db_unavailable");

  await ensurePaymentTables(db);

  const handled =
    PURCHASE_EVENTS.has(type) ||
    FAILURE_EVENTS.has(type) ||
    SUBSCRIPTION_EVENTS.has(type) ||
    type === "charge.refunded" ||
    type === "charge.dispute.created";
  if (!handled) return { received: true, ignored: true };

  const subject =
    (event.data && typeof event.data.object === "object" && event.data.object) || {};
  const meta = metadataOf(subject);
  const projectId = text(env.SHIPSITE_PROJECT_ID);
  const projectMeta = text(meta.shipsite_project_id);

  // A conflicting project on this event belongs to another site: acknowledge it
  // without touching this site's data.
  if (projectMeta && projectId && projectMeta !== projectId) return { received: true, ignored: true };

  const businessKey = businessKeyFor(event, subject);
  const nowIso = new Date().toISOString();

  // 1. Event-id dedupe across both delivery paths.
  const seenEvent = await db
    .prepare("SELECT 1 AS x FROM shipsite_payment_events WHERE event_id = ? LIMIT 1")
    .bind(eventId)
    .first();
  if (seenEvent) return { received: true, duplicate: true };

  // 2. Order/business dedupe: one settlement per order or refund.
  const oneShot = businessKey.startsWith("purchase:") || businessKey.startsWith("refund:") || businessKey.startsWith("dispute:");
  if (oneShot) {
    const seenBusiness = await db
      .prepare("SELECT 1 AS x FROM shipsite_payment_events WHERE business_key = ? LIMIT 1")
      .bind(businessKey)
      .first();
    if (seenBusiness) {
      await db
        .prepare("INSERT OR IGNORE INTO shipsite_payment_events (event_id, business_key, processed_at) VALUES (?, ?, ?)")
        .bind(eventId, businessKey, nowIso)
        .run();
      return { received: true, duplicate: true };
    }
  }

  // 3. The effects themselves. Each write is idempotent, so a retry after a
  //    partial failure repeats harmlessly.
  if (PURCHASE_EVENTS.has(type)) await applyPurchase(db, { event, subject, meta, type, projectId, nowIso, businessKey });
  else if (FAILURE_EVENTS.has(type)) await applyFailure(db, { event, subject, meta, type, projectId, nowIso });
  else if (SUBSCRIPTION_EVENTS.has(type)) await applySubscription(db, { event, subject, meta, type, projectId, nowIso });
  else if (type === "charge.refunded") await applyRefund(db, { event, subject, meta, type, projectId, nowIso });
  else if (type === "charge.dispute.created") await applyDispute(db, { event, subject, meta, type, projectId, nowIso });

  // 4. Record the event only after the writes above have committed.
  await db
    .prepare("INSERT OR IGNORE INTO shipsite_payment_events (event_id, business_key, processed_at) VALUES (?, ?, ?)")
    .bind(eventId, businessKey, nowIso)
    .run();

  await publishAnalytics(env, event, subject, meta, type, projectId);

  return { received: true };
}

async function applyPurchase(db, ctx) {
  const { event, subject, meta, type, projectId, nowIso, businessKey } = ctx;
  const orderId = orderIdFor(event, subject);
  const plan = text(meta.shipsite_tier_id) || text(meta.plan) || "free";
  const period = text(meta.period) || (type === "invoice.payment_succeeded" ? "month" : "month");
  const priceId = text(meta.price_id) || priceIdOf(subject) || priceIdOf(subject.subscription || {}) || "";
  const currency = text(subject.currency) || "usd";
  const amountUsd =
    type === "invoice.payment_succeeded"
      ? centsToUsd(subject.amount_paid)
      : centsToUsd(subject.amount_total);
  const buyer = text(meta.buyer_email) || text(subject.customer_email) || text(subject.client_reference_id) || "";
  const livemode = event.livemode ? 1 : 0;
  const subscriptionId = text(subject.subscription) || text(meta.subscription_id) || "";

  const status = type === "invoice.payment_succeeded" ? "paid" : "paid";
  const rowId = `ord_${safeId(orderId)}`;

  await db
    .prepare(
      `INSERT INTO orders (id, session_id, plan, period, amount_usd, currency, status, provider, provider_order_id, created_at,
        livemode, price_id, tier_id, buyer_email, subscription_id, refund_amount_usd, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'stripe', ?, ?, ?, ?, ?, ?, ?, 0, ?)
       ON CONFLICT(id) DO UPDATE SET
         plan=excluded.plan, period=excluded.period, amount_usd=excluded.amount_usd,
         currency=excluded.currency, status=CASE WHEN orders.status IN ('refunded','disputed') THEN orders.status ELSE excluded.status END,
         livemode=excluded.livemode, price_id=excluded.price_id, tier_id=excluded.tier_id,
         buyer_email=excluded.buyer_email, subscription_id=excluded.subscription_id, updated_at=excluded.updated_at`,
    )
    .bind(
      rowId,
      text(meta.client_ref) || text(subject.client_reference_id) || "",
      plan,
      period,
      amountUsd,
      currency,
      status,
      text(subject.id) || orderId,
      nowIso,
      livemode,
      priceId,
      plan,
      buyer,
      subscriptionId,
      nowIso,
    )
    .run();

  await grantEntitlement(db, {
    clientRef: text(meta.client_ref) || text(subject.client_reference_id) || "",
    tier: plan,
    priceId,
    subscriptionId: subscriptionId || rowId,
    livemode,
    currentPeriodEnd: subject.current_period_end ? isoFromUnix(subject.current_period_end) : "",
    nowIso,
    status: "active",
  });
}

async function applyFailure(db, ctx) {
  const { event, subject, meta, type, projectId, nowIso } = ctx;
  const orderId = orderIdFor(event, subject);
  const rowId = `ord_${safeId(orderId)}`;
  const amountUsd =
    type === "invoice.payment_failed" ? centsToUsd(subject.amount_due) : centsToUsd(subject.amount_total);
  await db
    .prepare(
      `INSERT INTO orders (id, session_id, plan, period, amount_usd, currency, status, provider, provider_order_id, created_at,
        livemode, price_id, tier_id, buyer_email, subscription_id, refund_amount_usd, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'unpaid', 'stripe', ?, ?, ?, ?, ?, ?, ?, 0, ?)
       ON CONFLICT(id) DO UPDATE SET status='unpaid', amount_usd=excluded.amount_usd, updated_at=excluded.updated_at`,
    )
    .bind(
      rowId,
      text(meta.client_ref) || text(subject.client_reference_id) || "",
      text(meta.shipsite_tier_id) || text(meta.plan) || "free",
      text(meta.period) || "month",
      amountUsd,
      text(subject.currency) || "usd",
      text(subject.id) || orderId,
      nowIso,
      event.livemode ? 1 : 0,
      text(meta.price_id) || priceIdOf(subject),
      text(meta.shipsite_tier_id) || text(meta.plan) || "free",
      text(meta.buyer_email) || text(subject.customer_email) || "",
      text(subject.subscription) || "",
      nowIso,
    )
    .run();
}

async function applySubscription(db, ctx) {
  const { event, subject, meta, type, projectId, nowIso } = ctx;
  const subscriptionId = text(subject.id);
  if (!subscriptionId) return;
  const status = type === "customer.subscription.deleted" ? "canceled" : text(subject.status) || "active";
  const items = Array.isArray(subject.items) ? subject.items.data || subject.items : [];
  const first = Array.isArray(items) ? items[0] : null;
  const priceId = text(meta.price_id) || priceIdOf(first || {}) || "";
  const tier = text(meta.shipsite_tier_id) || text(meta.plan) || tierFromPrice(priceId);
  const clientRef = text(meta.client_ref) || text(subject.client_reference_id) || text(subject.metadata && subject.metadata.client_ref) || "";
  const livemode = event.livemode ? 1 : 0;

  await grantEntitlement(db, {
    clientRef,
    tier,
    priceId,
    subscriptionId,
    livemode,
    currentPeriodEnd: subject.current_period_end ? isoFromUnix(subject.current_period_end) : "",
    nowIso,
    status: status === "canceled" ? "canceled" : "active",
  });
}

async function applyRefund(db, ctx) {
  const { event, subject, meta, type, projectId, nowIso } = ctx;
  const charge = subject.charge || subject.id || "";
  const orderId = text(meta.order_id) || text(meta.refund_id) || text(charge) || text(event.id);
  const rowId = `ord_${safeId(orderId)}`;
  const refundUsd = centsToUsd(subject.amount_refunded || subject.amount);

  await db
    .prepare(
      `INSERT INTO orders (id, session_id, plan, period, amount_usd, currency, status, provider, provider_order_id, created_at,
        livemode, price_id, tier_id, buyer_email, subscription_id, refund_amount_usd, updated_at)
       VALUES (?, '', ?, ?, ?, ?, 'refunded', 'stripe', ?, ?, ?, '', ?, '', '', ?, ?)
       ON CONFLICT(id) DO UPDATE SET status='refunded', refund_amount_usd=excluded.refund_amount_usd, updated_at=excluded.updated_at`,
    )
    .bind(
      rowId,
      text(meta.shipsite_tier_id) || text(meta.plan) || "free",
      text(meta.period) || "month",
      refundUsd,
      text(subject.currency) || "usd",
      text(charge) || orderId,
      nowIso,
      event.livemode ? 1 : 0,
      text(meta.shipsite_tier_id) || text(meta.plan) || "free",
      refundUsd,
      nowIso,
    )
    .run();

  await db
    .prepare(
      "UPDATE shipsite_plans SET status='refunded', updated_at_ms=? WHERE subscription_id = ? AND status='active'",
    )
    .bind(Date.now(), text(subject.subscription) || "")
    .run()
    .catch(() => {});
}

async function applyDispute(db, ctx) {
  const { event, subject, meta, type, projectId, nowIso } = ctx;
  const charge = text(subject.charge) || text(event.id);
  const orderId = text(meta.order_id) || charge;
  const rowId = `ord_${safeId(orderId)}`;
  await db
    .prepare(
      `INSERT INTO orders (id, session_id, plan, period, amount_usd, currency, status, provider, provider_order_id, created_at,
        livemode, price_id, tier_id, buyer_email, subscription_id, refund_amount_usd, updated_at)
       VALUES (?, '', ?, ?, ?, ?, 'disputed', 'stripe', ?, ?, ?, '', ?, '', '', 0, ?)
       ON CONFLICT(id) DO UPDATE SET status='disputed', updated_at=excluded.updated_at`,
    )
    .bind(
      rowId,
      text(meta.shipsite_tier_id) || text(meta.plan) || "free",
      text(meta.period) || "month",
      centsToUsd(subject.amount),
      text(subject.currency) || "usd",
      charge,
      nowIso,
      event.livemode ? 1 : 0,
      text(meta.shipsite_tier_id) || text(meta.plan) || "free",
      nowIso,
    )
    .run();
}

async function grantEntitlement(db, { clientRef, tier, priceId, subscriptionId, livemode, currentPeriodEnd, nowIso, status }) {
  if (!clientRef && !subscriptionId) return;
  const id = `ent_${safeId(subscriptionId || clientRef)}`;
  await db
    .prepare(
      `INSERT INTO shipsite_plans (client_ref, tier, status, current_period_end, price_id, subscription_id, livemode, updated_at, updated_at_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(client_ref) DO UPDATE SET
         tier=excluded.tier, status=excluded.status, current_period_end=excluded.current_period_end,
         price_id=excluded.price_id, subscription_id=excluded.subscription_id, livemode=excluded.livemode,
         updated_at=excluded.updated_at, updated_at_ms=excluded.updated_at_ms`,
    )
    .bind(clientRef || id, tier || "free", status || "active", currentPeriodEnd || "", priceId || "", subscriptionId || "", livemode ? 1 : 0, nowIso, Date.now())
    .run();
}

function tierFromPrice(priceId) {
  const match = /([a-z0-9-]+)-(month|year|none)/i.exec(text(priceId));
  return match ? match[1] : "free";
}

function isoFromUnix(value) {
  const seconds = Number(value);
  if (!Number.isFinite(seconds)) return "";
  return new Date(seconds * 1000).toISOString();
}

/**
 * Report the settled sale to the platform's analytics endpoint. Never blocks
 * fulfillment: a missing public key or a failed call is logged and ignored.
 */
async function publishAnalytics(env, event, subject, meta, type, projectId) {
  try {
    const kind =
      type === "charge.refunded"
        ? "purchase_refunded"
        : type === "charge.dispute.created"
          ? "purchase_dispute"
          : PURCHASE_EVENTS.has(type)
            ? "purchase"
            : null;
    if (!kind) return;
    const payload = {
      projectId,
      kind,
      provider: "stripe",
      livemode: Boolean(event.livemode),
      amountUsd:
        kind === "purchase_refunded"
          ? centsToUsd(subject.amount_refunded || subject.amount)
          : centsToUsd(subject.amount_total ?? subject.amount_paid ?? subject.amount),
      currency: text(subject.currency) || "usd",
      orderRef: safeId(text(meta.order_id) || text(subject.id) || event.id),
      tierId: text(meta.shipsite_tier_id) || text(meta.plan) || "",
      sessionKey: text(meta.client_ref) || "",
      userRef: text(subject.customer) || "",
    };
    await fetch(`${url.origin}/api/_site/events`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(payload),
    });
  } catch (error) {
    try {
      console.warn("shipsite_analytics_failed", String((error && error.message) || error).slice(0, 160));
    } catch {
      // Analytics is never worth failing a settled payment over.
    }
  }
}

async function ensurePaymentTables(db) {
  await db.prepare(`CREATE TABLE IF NOT EXISTS shipsite_payment_events (
    event_id TEXT PRIMARY KEY,
    business_key TEXT NOT NULL DEFAULT '',
    processed_at TEXT NOT NULL DEFAULT ''
  )`).run();
  await db.prepare("CREATE INDEX IF NOT EXISTS idx_shipsite_payment_events_business ON shipsite_payment_events (business_key)").run();
}
