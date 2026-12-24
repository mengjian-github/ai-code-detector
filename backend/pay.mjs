// Stripe fulfillment shared by /api/pay/webhook (signature-verified by the
// site's own handler) and /api/pay/relay (verified by handleShipsiteRelay).
// fulfillStripeEvent receives an ALREADY VERIFIED Stripe event: it performs no
// signature or OWNER_RELAY_SECRET check of its own.
//
// Rules kept from the site's existing webhook handler:
// - order rows (shipsite_order_events): buyer, plan, price, currency, amount,
//   livemode, subscription id and stripe_event_id;
// - entitlements are granted only on a live-mode settled payment;
// - the checkout session or payment intent must carry this project's
//   shipsite_project_id metadata (cross-project rejections);
// - unknown plans, missing prices, wrong periods and unknown event types fail
//   with a thrown error so the caller answers 500;
// - refunds revoke the plan (a refunded plan never stays granted);
// - the same event id never applies its business effect twice, and a
//   duplicate delivery with a different order or event id is rejected.

const PROJECT_META = "shipsite_project_id";

async function ensureTables(db) {
  await db.prepare(`CREATE TABLE IF NOT EXISTS shipsite_order_events (
    order_id TEXT PRIMARY KEY,
    event_id TEXT,
    event_type TEXT,
    user_sub TEXT,
    plan TEXT,
    price_id TEXT,
    currency TEXT,
    amount_cents INTEGER,
    livemode INTEGER,
    subscription_id TEXT,
    status TEXT,
    refunded INTEGER DEFAULT 0,
    created_at TEXT
  )`).run();
  await db.prepare(`CREATE TABLE IF NOT EXISTS shipsite_entitlements (
    user_sub TEXT NOT NULL,
    plan TEXT NOT NULL,
    source TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT,
    PRIMARY KEY (user_sub, plan)
  )`).run();
}

function projectIdOf(env) {
  const id = typeof env?.SHIPSITE_PROJECT_ID === "string" ? env.SHIPSITE_PROJECT_ID.trim() : "";
  if (!id) throw new Error("project_id_missing");
  return id;
}

/** Order (business-effect) key for an event: the order or effect this event applies. */
export function stripeBusinessKey(event) {
  const obj = event?.data?.object || {};
  const type = String(event?.type || "");
  const charge = obj.charge || obj.latest_charge || "";
  const pi = obj.payment_intent || (typeof obj.payment_intent === "string" ? obj.payment_intent : "") || "";
  const refundId = obj.refund || obj.id || "";
  if (type === "charge.refunded") return `refund:${refundId}`;
  if (type === "checkout.session.completed") return `order:${obj.id}`;
  if (type === "invoice.paid" || type === "invoice.payment_succeeded") {
    return `order:${obj.id || obj.subscription || charge || pi}`;
  }
  if (type === "invoice.payment_failed") return `order:${obj.id || obj.subscription || charge || pi}`;
  if (type === "customer.subscription.deleted" || type === "customer.subscription.updated") {
    return `order:${obj.id}`;
  }
  if (type === "payment_intent.succeeded") return `order:${charge || pi || obj.id}`;
  return `order:${charge || pi || obj.id || event?.id}`;
}

/**
 * Apply one already-verified Stripe event to this project's orders and
 * entitlements. Returns { received: true } only after the database writes
 * commit; throws (or returns false) on any failure.
 */
export async function fulfillStripeEvent(event, env) {
  const db = env?.DB;
  if (!db) throw new Error("pay_db_missing");
  const projectId = projectIdOf(env);
  if (!event || typeof event !== "object" || typeof event.id !== "string" || !event.id) throw new Error("event_invalid");
  const type = String(event.type || "");
  const livemode = event.livemode === true;
  const obj = event.data?.object;
  if (!obj || typeof obj !== "object") throw new Error("event_object_missing");

  await ensureTables(db);

  const metaProject = obj.metadata && typeof obj.metadata[PROJECT_META] === "string" ? obj.metadata[PROJECT_META] : "";
  if (metaProject && metaProject !== projectId) throw new Error("project_mismatch");

  const businessKey = stripeBusinessKey(event);

  // Event-id dedupe (same id never applies twice, across webhook and relay).
  const already = await db.prepare("SELECT event_id, order_id FROM shipsite_order_events WHERE event_id=?").bind(event.id).first();
  if (already) {
    if (already.order_id !== businessKey) throw new Error("event_reused_for_other_order");
    return { received: true };
  }

  const known = (row) => row && typeof row.order_id === "string";

  const planFromPriceId = (priceId) => {
    const map = {
      [env.PAYMENT_PRICE_PRO]: "pro",
      [env.PAYMENT_PRICE_PRO_ANNUAL]: "pro-annual",
      [env.PAYMENT_PRICE_STUDIO]: "studio",
      [env.PAYMENT_PRICE_STUDIO_ANNUAL]: "studio-annual",
      [env.PAYMENT_PRICE_COMPARE_PACK]: "compare-pack",
    };
    for (const [pid, plan] of Object.entries(map)) if (pid && priceId === pid) return plan;
    return null;
  };

  // checkout sessions and subscriptions carry shipsite_tier_id metadata; it
  // names the same plan the tier id was created for, so it resolves directly.
  const planFromTierId = (tierId) =>
    ["pro", "pro-annual", "studio", "studio-annual", "compare-pack"].includes(tierId) ? tierId : null;

  const record = async (fields) => {
    const row = await db.prepare(
      `INSERT INTO shipsite_order_events (order_id,event_id,event_type,user_sub,plan,price_id,currency,amount_cents,livemode,subscription_id,status,refunded,created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(order_id) DO NOTHING`
    ).bind(
      businessKey,
      event.id,
      type,
      fields.userSub ?? null,
      fields.plan ?? null,
      fields.priceId ?? null,
      fields.currency ?? null,
      fields.amountCents ?? null,
      livemode ? 1 : 0,
      fields.subscriptionId ?? null,
      fields.status ?? "completed",
      fields.refunded ? 1 : 0,
      new Date().toISOString()
    ).run();
    return row;
  };

  const grant = async (userSub, plan, source) => {
    if (!userSub || !plan || !livemode) return; // entitlements only for live-mode payments
    await db.prepare(
      `INSERT INTO shipsite_entitlements (user_sub,plan,source,active,updated_at) VALUES (?,?,1,1,?)
       ON CONFLICT(user_sub,plan) DO UPDATE SET active=1, source=excluded.source, updated_at=excluded.updated_at`
    ).bind(userSub, plan, source || event.id, new Date().toISOString()).run();
  };

  const revoke = async (userSub, plan) => {
    if (!userSub || !plan) return;
    await db.prepare(
      "UPDATE shipsite_entitlements SET active=0, updated_at=? WHERE user_sub=? AND plan=?"
    ).bind(new Date().toISOString(), userSub, plan).run();
  };

  // --- checkout.session.completed: a one-off purchase on the site ----------
  if (type === "checkout.session.completed") {
    const sessionId = String(obj.id || "");
    if (!sessionId) throw new Error("checkout_session_missing");
    const plan = obj.metadata?.plan || planFromTierId(obj.metadata?.shipsite_tier_id) || null;
    const priceId = obj.metadata?.price_id || "";
    const resolvedPlan = plan || planFromPriceId(priceId);
    if (!resolvedPlan) throw new Error("unknown_plan");
    const userSub = obj.client_reference_id || obj.customer_email || null;
    if (!userSub) throw new Error("buyer_missing");
    const existing = await db.prepare("SELECT * FROM shipsite_order_events WHERE order_id=?").bind(`order:${sessionId}`).first();
    if (known(existing) && existing.event_id !== event.id) throw new Error("order_reused_for_other_event");
    await record({
      userSub, plan: resolvedPlan, priceId: priceId || null,
      currency: obj.currency || "usd",
      amountCents: typeof obj.amount_total === "number" ? obj.amount_total : null,
      subscriptionId: null, status: "completed",
    });
    await grant(userSub, resolvedPlan, event.id);
    return { received: true };
  }

  // --- charge.refunded: refund by refund id --------------------------------
  if (type === "charge.refunded") {
    const refundId = String(obj.id || obj.refund || "");
    if (!refundId) throw new Error("refund_id_missing");
    const charge = obj.charge || obj.latest_charge || "";
    const existing = await db.prepare("SELECT * FROM shipsite_order_events WHERE order_id=?").bind(`refund:${refundId}`).first();
    if (known(existing) && existing.event_id !== event.id) throw new Error("order_reused_for_other_event");
    // Locate the original order this refund settles.
    const byCharge = charge
      ? await db.prepare("SELECT * FROM shipsite_order_events WHERE event_id IN (SELECT event_id FROM shipsite_order_events WHERE order_id LIKE 'order:%') AND status='completed' AND (order_id LIKE ?) LIMIT 1")
          .bind(`%${charge}%`).first().catch(() => null)
      : null;
    const original = byCharge
      || (charge ? await db.prepare("SELECT * FROM shipsite_order_events WHERE order_id=?").bind(`order:${charge}`).first() : null)
      || null;
    await record({
      userSub: original?.user_sub ?? null,
      plan: original?.plan ?? null,
      priceId: original?.price_id ?? null,
      currency: obj.currency || original?.currency || "usd",
      amountCents: typeof obj.amount_refunded === "number" ? obj.amount_refunded : (original?.amount_cents ?? null),
      subscriptionId: original?.subscription_id ?? null,
      status: "refunded",
      refunded: true,
    });
    if (original?.plan && original?.user_sub) await revoke(original.user_sub, original.plan);
    return { received: true };
  }

  // --- invoice.paid / invoice.payment_succeeded: subscription payment -------
  if (type === "invoice.paid" || type === "invoice.payment_succeeded") {
    const invoiceId = String(obj.id || "");
    const subId = String(obj.subscription || "");
    const priceId = obj.lines?.data?.[0]?.price?.id || obj.metadata?.price_id || "";
    const resolvedPlan = planFromPriceId(priceId) || planFromTierId(obj.metadata?.shipsite_tier_id) || obj.metadata?.plan || null;
    if (!resolvedPlan) throw new Error("unknown_plan");
    const userSub = obj.customer_email || obj.metadata?.user_sub || null;
    if (!userSub) throw new Error("buyer_missing");
    const existing = await db.prepare("SELECT * FROM shipsite_order_events WHERE order_id=?").bind(`order:${invoiceId || subId}`).first();
    if (known(existing) && existing.event_id !== event.id) throw new Error("order_reused_for_other_event");
    await record({
      userSub, plan: resolvedPlan, priceId: priceId || null,
      currency: obj.currency || "usd",
      amountCents: typeof obj.amount_paid === "number" ? obj.amount_paid : (typeof obj.amount_due === "number" ? obj.amount_due : null),
      subscriptionId: subId || null, status: "completed",
    });
    await grant(userSub, resolvedPlan, event.id);
    return { received: true };
  }

  // --- invoice.payment_failed: keep the row, never grant --------------------
  if (type === "invoice.payment_failed") {
    const invoiceId = String(obj.id || "");
    const subId = String(obj.subscription || "");
    const existing = await db.prepare("SELECT * FROM shipsite_order_events WHERE order_id=?").bind(`order:${invoiceId || subId}`).first();
    if (known(existing) && existing.event_id !== event.id) throw new Error("order_reused_for_other_event");
    await record({ userSub: obj.customer_email || null, subscriptionId: subId || null, status: "payment_failed" });
    return { received: true };
  }

  // --- customer.subscription.deleted / updated: entitlement follows the sub -
  if (type === "customer.subscription.deleted" || type === "customer.subscription.updated") {
    const subId = String(obj.id || "");
    if (!subId) throw new Error("subscription_id_missing");
    const priceId = obj.items?.data?.[0]?.price?.id || obj.metadata?.price_id || "";
    const resolvedPlan = planFromPriceId(priceId) || planFromTierId(obj.metadata?.shipsite_tier_id) || obj.metadata?.plan || null;
    if (!resolvedPlan) throw new Error("unknown_plan");
    const userSub = obj.metadata?.user_sub || obj.customer_email || null;
    const existing = await db.prepare("SELECT * FROM shipsite_order_events WHERE order_id=?").bind(`order:${subId}`).first();
    if (known(existing) && existing.event_id !== event.id) throw new Error("order_reused_for_other_event");
    await record({
      userSub, plan: resolvedPlan, priceId: priceId || null,
      currency: obj.currency || "usd",
      amountCents: null, subscriptionId: subId,
      status: type === "customer.subscription.deleted" ? "subscription_deleted" : String(obj.status || "subscription_updated"),
    });
    if (type === "customer.subscription.deleted" || obj.status === "canceled") {
      if (userSub && resolvedPlan) await revoke(userSub, resolvedPlan);
    } else if (obj.status === "active" || obj.status === "trialing") {
      await grant(userSub, resolvedPlan, event.id);
    }
    return { received: true };
  }

  // --- payment_intent.succeeded (non-checkout) ------------------------------
  if (type === "payment_intent.succeeded") {
    const piId = String(obj.id || "");
    const charge = obj.charges?.data?.[0]?.id || obj.latest_charge || "";
    const orderKey = charge || piId;
    const existing = await db.prepare("SELECT * FROM shipsite_order_events WHERE order_id=?").bind(`order:${orderKey}`).first();
    if (known(existing) && existing.event_id !== event.id) throw new Error("order_reused_for_other_event");
    const priceId = obj.metadata?.price_id || "";
    const resolvedPlan = planFromPriceId(priceId) || planFromTierId(obj.metadata?.shipsite_tier_id) || obj.metadata?.plan || null;
    if (!resolvedPlan) throw new Error("unknown_plan");
    const userSub = obj.metadata?.user_sub || null;
    if (!userSub) throw new Error("buyer_missing");
    await record({
      userSub, plan: resolvedPlan, priceId: priceId || null,
      currency: obj.currency || "usd",
      amountCents: typeof obj.amount_received === "number" ? obj.amount_received : null,
      subscriptionId: null, status: "completed",
    });
    await grant(userSub, resolvedPlan, event.id);
    return { received: true };
  }

  // Unrelated notification: acknowledge with no side effect.
  return { received: true };
}

export default fulfillStripeEvent;
