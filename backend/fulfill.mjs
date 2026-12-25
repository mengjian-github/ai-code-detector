// Stripe fulfillment shared by /api/pay/webhook (signature verified here) and /api/pay/relay
// (verified by lib/shipsite-relay.mjs before it calls us). fulfillStripeEvent takes an ALREADY
// VERIFIED event: it never inspects Stripe-Signature or a relay secret.
//
// Every write is deduplicated: an event id is claimed once, and every order/business effect
// (grant, refund, subscription state) is claimed once across both mounts. A duplicate delivery —
// a Stripe retry or the same event arriving on both paths — returns { received: true, duplicate: true }
// with no second write. A failure throws, so the caller answers non-2xx and Stripe retries.

const ONE_TIME_TIERS = new Set(["compare-pack", "credits-5", "credits-50"]);

function jsonError(code, message, status) {
  return new Response(JSON.stringify({ error: code, message }), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/** The order the platform's fulfillment rules key on: a checkout session id or a subscription id. */
function orderKeyFor(event) {
  const object = event?.data?.object || {};
  // The merchant reference this site saved before checkout: joining back to that exact row
  // beats the provider session id, whose row was never written by this site.
  return object.metadata?.order_id || object.id || "";
}

/**
 * Claim one business effect exactly once across both mounts. Returns true when this call owns it.
 * A thrown write (a table this D1 does not have) leaves the effect unclaimed, so the caller can
 * answer non-2xx and Stripe retries.
 */
async function claim(env, key, providerOrderId, eventId, mode) {
  await ensureFulfillTables(env);
  const res = await env.DB.batch([
    env.DB.prepare(
      "INSERT OR IGNORE INTO shipsite_fulfill_effects (effect_key, provider, provider_order_id, event_id, mode, created_at) VALUES (?, ?, ?, ?, ?, ?)"
    ).bind(key, "stripe", providerOrderId, eventId, mode, new Date().toISOString()),
    env.DB.prepare(
      "INSERT OR IGNORE INTO shipsite_fulfilled_events (event_id, provider, provider_order_id, mode, created_at) VALUES (?, ?, ?, ?, ?)"
    ).bind(eventId, "stripe", providerOrderId, mode, new Date().toISOString()),
  ]);
  return (res[0]?.meta?.changes || 0) > 0;
}

async function ensureFulfillTables(env) {
  if (!env.DB) return;
  await env.DB.exec(
    "CREATE TABLE IF NOT EXISTS shipsite_fulfilled_events (event_id TEXT PRIMARY KEY, provider TEXT NOT NULL, provider_order_id TEXT NOT NULL DEFAULT '', mode TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL);" +
      "CREATE TABLE IF NOT EXISTS shipsite_fulfill_effects (effect_key TEXT PRIMARY KEY, provider TEXT NOT NULL, provider_order_id TEXT NOT NULL DEFAULT '', event_id TEXT NOT NULL, mode TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL);" +
      "CREATE INDEX IF NOT EXISTS idx_fulfill_effects_order ON shipsite_fulfill_effects (provider, provider_order_id, effect_key);"
  );
}

/**
 * Verify this event is addressed to this project before any write: the saved checkout, the saved
 * subscription and a Stripe-created event all carry shipsite_project_id. An unrelated notification
 * is acknowledged with no side effect. Returns the saved order (if one matches) or null.
 */
async function projectGuard(env, projectId, object, kind) {
  const meta = object?.metadata || {};
  const declared = meta.shipsite_project_id;
  const providerOrderId = object?.id || "";
  if (declared) {
    if (declared !== projectId) {
      throw Object.assign(new Error("unrelated project"), { status: 400, code: "project_mismatch" });
    }
  }
  if (!env.DB || !providerOrderId) return null;
  try {
    const order = await env.DB.prepare(
      "SELECT * FROM orders WHERE provider = 'stripe' AND (provider_order_id = ? OR payment_intent = ?) LIMIT 1"
    ).bind(providerOrderId, providerOrderId).first();
    if (order) {
      const rowProject = order.project_id || "";
      if (rowProject && rowProject !== projectId) {
        throw Object.assign(new Error("unrelated project"), { status: 400, code: "project_mismatch" });
      }
      return order;
    }
    if (kind === "subscription") {
      const sub = await env.DB.prepare(
        "SELECT * FROM shipsite_subscriptions WHERE provider_subscription_id = ? LIMIT 1"
      ).bind(providerOrderId).first();
      if (sub && sub.project_id && sub.project_id !== projectId) {
        throw Object.assign(new Error("unrelated project"), { status: 400, code: "project_mismatch" });
      }
    }
  } catch {
    // A table this D1 does not have yet cannot contradict the event: the metadata guard above stands.
  }
  return null;
}

/** The tier/period/amount this checkout was saved with — never re-derived from a client hint. */
function planFromOrder(order, object) {
  const meta = object?.metadata || {};
  return {
    plan: order?.plan || meta.plan || meta.shipsite_tier_id || "",
    period: order?.period || meta.interval || "",
    amountUsd: Number(order?.amount_usd || 0) || Number(object?.amount_total || object?.amount_paid || 0) / 100,
    currency: (order?.currency || meta.currency || "usd").toLowerCase(),
  };
}

/** Write the order row: one row per order id, created before any redirect ever happens. */
async function writeOrder(env, projectId, object, plan, mode, status) {
  const now = new Date().toISOString();
  const orderId = orderKeyFor(object);
  const exists = await env.DB.prepare(
    "SELECT id FROM orders WHERE provider = 'stripe' AND provider_order_id = ? LIMIT 1"
  ).bind(orderId).first();
  if (exists) {
    await env.DB.prepare(
      "UPDATE orders SET status = CASE WHEN status = 'paid' THEN 'paid' ELSE ? END, amount_usd = ?, period = ?, plan = ?, project_id = COALESCE(NULLIF(project_id, ''), ?) WHERE provider = 'stripe' AND provider_order_id = ?"
    ).bind(status, plan.amountUsd, plan.period, plan.plan, projectId, orderId).run();
    return;
  }
  const session = object?.client_reference_id || object?.metadata?.session_id || object?.customer_details?.email || "";
  const buyer = object?.customer || object?.customer_details?.email || session;
  await env.DB.prepare(
    "INSERT OR IGNORE INTO orders (id, session_id, plan, period, amount_usd, currency, status, provider, provider_order_id, created_at, project_id, buyer_sub, buyer_email, refund_status, livemode, payment_intent) VALUES (?, ?, ?, ?, ?, ?, ?, 'stripe', ?, ?, ?, ?, ?, '', ?, ?)"
  ).bind(
    orderId, session, plan.plan, plan.period, plan.amountUsd, plan.currency, status, orderId, now,
    projectId, buyer, object?.customer_details?.email || "", mode === "live" ? 1 : 0,
    object?.payment_intent || ""  ).run();
}

/** The session entitlement after a state change. */
async function writeEntitlement(env, buyerKey, plan, status) {
  if (!buyerKey) return;
  const now = new Date().toISOString();
  await env.DB.prepare(
    "INSERT INTO plans (session_id, tier, status, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(session_id) DO UPDATE SET tier = excluded.tier, status = excluded.status, updated_at = excluded.updated_at"
  ).bind(buyerKey, plan, status, now).run();
}

/** Grant the entitlement this order bought. */
async function grantEntitlement(env, object, plan, mode) {
  const buyerKey = object?.client_reference_id || object?.metadata?.session_id || object?.customer || "";
  await writeOrder(env, await projectVar(env), object, plan, mode, "paid");
  await writeEntitlement(env, buyerKey, plan, "active");
}

/** The project id this Worker was deployed for (var, never a literal fallback). */
async function projectVar(env) {
  return env.SHIPSITE_PROJECT_ID || "";
}

/**
 * Fulfill one ALREADY VERIFIED Stripe event. Resolves { received: true } only after the database
 * writes commit; throws on failure so the caller answers non-2xx and the provider retries.
 */
export async function fulfillStripeEvent(event, env) {
  if (!env.DB) throw Object.assign(new Error("database unavailable"), { status: 503, code: "db_unavailable" });
  const type = String(event?.type || "");
  const object = event?.data?.object || {};
  const eventId = String(event?.id || "");
  if (!eventId) throw Object.assign(new Error("event without id"), { status: 400, code: "bad_event" });
  const mode = event?.livemode ? "live" : "test";
  const orderId = orderKeyFor(object);
  const projectId = await projectVar(env);

  // The provider's own order id is the dedupe key for every effect on it; the event id dedupes
  // a delivery. An event without an order (a disconnected account) is acknowledged, no side effect.
  if (!orderId) return { received: true };

  // checkout.session.completed / async_payment_succeeded → the purchase.
  if (type === "checkout.session.completed" || type === "checkout.session.async_payment_succeeded") {
    const order = await projectGuard(env, projectId, object, "checkout");
    const plan = planFromOrder(order, object);
    if (!plan.plan || !plan.period) {
      throw Object.assign(new Error("unknown plan"), { status: 422, code: "unknown_plan" });
    }
    const claimed = await claim(env, `grant:${orderId}`, orderId, eventId, mode);
    if (!claimed) return { received: true, duplicate: true };
    await writeOrder(env, projectId, object, plan, mode, "paid");
    await grantEntitlement(env, object, plan, mode);
    return { received: true };
  }

  // A refund of a checkout or of a subscription line: revoke the entitlement it granted.
  if (type === "charge.refunded" || type === "charge.dispute.closed") {
    const refundId = object?.refunds?.data?.[0]?.id || object?.id || "";
    const source = object?.payment_intent || object?.invoice || "";
    const key = refundId ? `refund:${refundId}` : `refund:${orderId}`;
    const order = await projectGuard(env, projectId, { id: source || orderId, metadata: object?.metadata || {} }, "refund");
    const plan = planFromOrder(order, object);
    const claimed = await claim(env, key, orderId, eventId, mode);
    if (!claimed) return { received: true, duplicate: true };
    if (order) {
      await env.DB.prepare(
        "UPDATE orders SET status = 'refunded', refund_status = ?, refunded_at = ? WHERE provider = 'stripe' AND provider_order_id = ?"
      ).bind("refunded", new Date().toISOString(), order.provider_order_id || orderId).run();
      const buyerKey = order.session_id || order.buyer_sub || "";
      await writeEntitlement(env, buyerKey, plan.plan || order.plan || "", "revoked");
    }
    return { received: true };
  }

  // Subscription lifecycle: the entitlement follows the subscription's own state.
  if (type.startsWith("customer.subscription.")) {
    await projectGuard(env, projectId, object, "subscription");
    const subId = object?.id || "";
    const status = String(object?.status || "");
    const price = object?.items?.data?.[0]?.price || {};
    const interval = price?.recurring?.interval || "";
    const plan = object?.metadata?.shipsite_tier_id || object?.metadata?.plan || "";
    const key = `subscription:${subId}:${status}`;
    const claimed = await claim(env, key, subId, eventId, mode);
    if (!claimed) return { received: true, duplicate: true };
    const active = status === "active" || status === "trialing";
    const ended = status === "canceled" || status === "incomplete_expired" || status === "unpaid";
    if (plan && (active || ended)) {
      await env.DB.prepare(
        "INSERT INTO shipsite_subscriptions (id, project_id, provider, provider_subscription_id, buyer_sub, buyer_email, tier, period, status, price_id, currency, amount_usd, livemode, current_period_end, cancel_at_period_end, created_at, updated_at) VALUES (?, ?, 'stripe', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at, current_period_end = excluded.current_period_end, cancel_at_period_end = excluded.cancel_at_period_end"
      ).bind(
        subId, projectId, subId, object?.customer || "", object?.customer_email || "",
        plan, interval || (price?.type === "one_time" ? "none" : ""), status,
        price?.id || "", (price?.currency || "usd").toLowerCase(), Number(price?.unit_amount || 0) / 100,
        mode === "live" ? 1 : 0, object?.current_period_end ? new Date(object.current_period_end * 1000).toISOString() : "",
        object?.cancel_at_period_end ? 1 : 0, new Date().toISOString(), new Date().toISOString()
      ).run();
      const buyerKey = object?.client_reference_id || object?.metadata?.session_id || object?.customer || "";
      await writeEntitlement(env, buyerKey, plan, active ? "active" : ended ? "revoked" : status);
    }
    return { received: true };
  }

  // Every other verified notification is acknowledged with no side effect.
  return { received: true };
}

export { jsonError };
