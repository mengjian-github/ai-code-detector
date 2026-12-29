// The site's own /api routes, served by the same Worker that serves the pages.
// Free-first launch: sign-in (Google) and payments are wired and respond with
// their fixed not-connected answers until the owner's keys are on the Worker.
// The analysis itself never touches this Worker — it runs in the browser.

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" };

function json(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), { status, headers: { ...JSON_HEADERS, ...extra } });
}

function redirect(location, status = 302) {
  return new Response(null, { status, headers: { location } });
}

const SESSION_COOKIE = "sid";

function hasGoogle(env) {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
}

function hasStripe(env) {
  const key = env.SHIPSITE_ENVIRONMENT === "production" ? env.PAYMENT_SECRET_KEY : env.PAYMENT_TEST_SECRET_KEY || env.PAYMENT_SECRET_KEY;
  return Boolean(key);
}

async function readSession(request, env) {
  const cookie = request.headers.get("cookie") || "";
  const m = cookie.match(new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;]+)`));
  if (!m || !env.DB) return null;
  const row = await env.DB.prepare("SELECT id, email, google_sub, expires_at FROM sessions WHERE id = ?").bind(m[1]).first();
  if (!row) return null;
  if (row.expires_at && row.expires_at < new Date().toISOString()) return null;
  return row;
}

function sessionCookie(id, maxAgeSeconds) {
  const attrs = `${SESSION_COOKIE}=${id}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSeconds}`;
  return attrs;
}

// The plans the checkout can sell (pricing contract). The webhook matches the
// local order against this catalog before it grants anything.
// Keyed by the exact tier ids the pricing page's checkout links carry
// (checkoutHref: <tier> or <tier>-annual; the Compare Credits ladder row).
// Intro offers are the platform's own way: a first-time-only promotion code
// (restrictions.first_time_transaction, amount off for one billing period).
const PLAN_CATALOG = {
  "pro": { tier: "pro", period: "monthly", mode: "subscription", amount_usd: 5, introVar: "INTRO_PROMO_PRO" },
  "pro-annual": { tier: "pro", period: "yearly", mode: "subscription", amount_usd: 50 },
  "studio": { tier: "studio", period: "monthly", mode: "subscription", amount_usd: 12, introVar: "INTRO_PROMO_STUDIO" },
  "studio-annual": { tier: "studio", period: "yearly", mode: "subscription", amount_usd: 120 },
  "compare-pack": { tier: "compare-pack", period: "once", mode: "payment", amount_usd: 9 },
};

/** The price id checkout charges with for a plan, from wrangler.toml's env vars. */
function priceVar(plan) {
  return `PRICE_${plan.replace(/-/g, "_").toUpperCase()}`;
}

/** The key the checkout charges with: production uses live keys, the preview test keys. */
function payKey(env) {
  return env.SHIPSITE_ENVIRONMENT === "production"
    ? env.PAYMENT_SECRET_KEY
    : env.PAYMENT_TEST_SECRET_KEY || env.PAYMENT_SECRET_KEY;
}

/* ── Shared, verified fulfillment ──────────────────────────────────────────────
 * One grant path for both the direct /api/pay/webhook handler and the platform
 * relay. It grants only when every check holds: the event type, a real paid
 * status (no_payment_required is never cash), a local pending order persisted
 * before checkout by payCheckout, the same project, plan, amount and currency,
 * and an idempotent transition from pending to paid keyed on the order row.
 * Any mismatch, unknown order or duplicate callback grants nothing and the
 * event is still acknowledged.
 */
export async function fulfillStripeCheckout(event, env) {
  if (!env.DB) return false;
  if (!event || !["checkout.session.completed", "checkout.session.async_payment_succeeded"].includes(event.type)) return false;
  const obj = event.data?.object || {};
  const meta = obj.metadata || {};
  if (obj.payment_status !== "paid") return true; // unpaid / no_payment_required: acknowledge, grant nothing
  const reference = String(meta.reference || obj.client_reference_id || "");
  if (!reference) return true;
  const order = await env.DB.prepare(
    "SELECT id, session_id, plan, amount_usd, currency, status FROM orders WHERE id = ?",
  ).bind(reference).first();
  // Unknown reference or an order not awaiting payment: no verified local order.
  if (!order || order.status !== "pending") return true;
  const catalog = PLAN_CATALOG[order.plan];
  if (!catalog) return true;
  // The same site, plan, tier, amount and currency as the saved checkout.
  if ((env.SHIPSITE_PROJECT_ID || "") && String(meta.shipsite_project_id || "") !== String(env.SHIPSITE_PROJECT_ID)) return true;
  if (String(meta.plan || order.plan) !== order.plan) return true;
  if (Math.round(Number(obj.amount_total ?? -1)) > Math.round(order.amount_usd * 100)) return true;
  if (String(obj.currency || "").toLowerCase() !== String(order.currency).toLowerCase()) return true;
  return await grantOrder(env, order, catalog, {
    subscription: String(obj.subscription || ""),
    paymentIntent: String(obj.payment_intent || ""),
    session: String(obj.id || ""),
    customer: String(obj.customer || ""),
    amountUsd: Number(obj.amount_total || 0) / 100 || order.amount_usd,
  });
}

/** Refunds by refund id and cancellations, both granted only from a paid local order. */
export async function handleStripeLifecycleEvent(event, env) {
  if (!env.DB || !event) return false;
  const obj = event.data?.object || {};
  if (event.type === "charge.refunded" || event.type === "refund.created") {
    const refundId = String(obj.id || "");
    if (!refundId) return true;
    const known = await env.DB.prepare("SELECT id FROM refunds WHERE id = ?").bind(refundId).first();
    if (known) return true; // duplicate retry
    const paymentIntent = String(obj.payment_intent || obj.charge || "");
    const order = await env.DB.prepare(
      "SELECT id, amount_usd, status FROM orders WHERE provider_order_id = ? AND status = 'paid'",
    ).bind(paymentIntent).first();
    if (!order) return true; // unrelated notification: acknowledge, no side effect
    await env.DB.prepare("INSERT INTO refunds (id, order_id, amount_usd, created_at) VALUES (?, ?, ?, ?)")
      .bind(refundId, order.id, (Number(obj.amount_refunded || obj.amount || 0)) / 100, new Date().toISOString()).run();
    // A refunded one-time purchase loses its entitlement; a refunded subscription
    // period is handled by customer.subscription.deleted (the owner cancels there).
    await env.DB.prepare(
      "UPDATE plans SET status = 'canceled', updated_at = ? WHERE session_id = (SELECT session_id FROM orders WHERE id = ?)",
    ).bind(new Date().toISOString(), order.id).run();
    await recordPayEvent(env, "refund", {
      provider: "stripe",
      order_id: order.id,
      refund_id: refundId,
      amount_usd: (Number(obj.amount_refunded || obj.amount || 0)) / 100,
    });
    return true;
  }
  if (event.type === "customer.subscription.deleted") {
    const sub = String(obj.id || "");
    if (!sub) return true;
    const order = await env.DB.prepare(
      "SELECT id FROM orders WHERE provider_order_id = ? AND status = 'paid'",
    ).bind(sub).first();
    if (!order) return true;
    await env.DB.prepare(
      "UPDATE plans SET status = 'canceled', updated_at = ? WHERE session_id = (SELECT session_id FROM orders WHERE id = ?)",
    ).bind(new Date().toISOString(), order.id).run();
    return true;
  }
  return false;
}

/** The one atomic, idempotent grant for both the signed webhook and the authenticated return refresh. */
async function grantOrder(env, order, catalog, ids = {}) {
  const providerOrderId = ids.subscription || ids.paymentIntent || ids.session || "";
  const paid = await env.DB.prepare(
    "UPDATE orders SET status = 'paid', provider_order_id = ?, customer = ? WHERE id = ? AND status = 'pending'",
  ).bind(providerOrderId, ids.customer || "", order.id).run();
  if (!paid?.meta?.changes) return false; // duplicate / concurrent callback: already granted
  await env.DB.prepare(
    "INSERT INTO plans (session_id, tier, status, updated_at) VALUES (?, ?, 'active', ?) ON CONFLICT(session_id) DO UPDATE SET tier = excluded.tier, status = 'active', updated_at = excluded.updated_at",
  ).bind(order.session_id, catalog.tier, new Date().toISOString()).run();
  await recordPayEvent(env, "purchase", {
    provider: "stripe",
    order_id: order.id,
    tier: catalog.tier,
    period: catalog.period,
    amount_usd: ids.amountUsd || order.amount_usd,
  });
  return true;
}

/** One funnel event the site owns; the sink ignores server-only names it does not know. */
async function recordPayEvent(env, name, props) {
  if (!env.DB) return;
  try {
    await env.DB.prepare(
      "INSERT INTO shipsite_events (id, name, path, props, occurred_at, sid) VALUES (?, ?, '', ?, ?, '')",
    ).bind(eventId(), `pay_${name}`, JSON.stringify(props).slice(0, 8000), new Date().toISOString()).run();
  } catch {
    // an event that cannot be stored never blocks a grant
  }
}

// --- Stripe webhook signature verification (v1 scheme) -----------------------
async function verifyStripeSignature(payload, header, secret) {
  if (!header || !secret) return false;
  const parts = Object.fromEntries(
    header.split(",").map((p) => p.split("=").map((s) => s.trim())).filter((kv) => kv.length === 2),
  );
  if (!parts.t || !parts.v1) return false;
  // Reject stale replayed payloads: the signed timestamp must be within 5 minutes.
  const stamp = Number(parts.t);
  if (!Number.isFinite(stamp) || Math.abs(Date.now() / 1000 - stamp) > 300) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${parts.t}.${payload}`));
  const expected = [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
  if (expected.length !== parts.v1.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ parts.v1.charCodeAt(i);
  return diff === 0;
}

// --- Route handlers -----------------------------------------------------------

async function contact(request, env) {
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid_body" }, 400);
  }
  const email = String(body.email || "").trim();
  const message = String(body.message || "").trim();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !message) {
    return json({ error: "invalid_fields" }, 400);
  }
  if (env.DB) {
    // Simple same-sender rate limit: at most 5 messages per address per hour.
    const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const recent = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM shipsite_contact_messages WHERE json_extract(payload, '$.email') = ? AND created_at > ?",
    ).bind(email, since).first();
    if ((recent?.n ?? 0) >= 5) return json({ error: "rate_limited" }, 429);
    const id = "msg_" + [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, "0")).join("");
    const payload = JSON.stringify({
      name: String(body.name || "").trim().slice(0, 200),
      email: email.slice(0, 320),
      message: message.slice(0, 5000),
    });
    await env.DB.prepare(
      "INSERT INTO shipsite_contact_messages (id, path, payload, created_at) VALUES (?, ?, ?, ?)",
    ).bind(id, new URL(request.url).pathname, payload, new Date().toISOString()).run();
  }
  return json({ stored: true });
}

async function savedChecks(request, env) {
  if (!hasGoogle(env)) return json({ error: "google_auth_not_configured" }, 409);
  const session = await readSession(request, env);
  if (!session) return json({ error: "unauthenticated" }, 401);
  if (request.method === "GET") {
    const rows = await env.DB.prepare(
      "SELECT id, title, summary, created_at, expires_at FROM saved_checks WHERE session_id = ? ORDER BY created_at DESC LIMIT 100",
    ).bind(session.id).all();
    return json({ checks: rows.results ?? [] });
  }
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid_body" }, 400);
  }
  const id = "chk_" + [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, "0")).join("");
  await env.DB.prepare(
    "INSERT INTO saved_checks (id, session_id, title, summary, evidence, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  ).bind(
    id,
    session.id,
    String(body.title || "").slice(0, 300),
    JSON.stringify(body.summary ?? {}).slice(0, 8000),
    JSON.stringify(body.evidence ?? []).slice(0, 8000),
    new Date().toISOString(),
    new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString(),
  ).run();
  return json({ saved: true, id }, 201);
}

/** Is this request a browser navigation (a visitor clicked a link) rather than a fetch? */
function isBrowserNavigation(request) {
  const accept = request.headers.get("accept") || "";
  const mode = request.headers.get("sec-fetch-mode") || "";
  return accept.includes("text/html") || mode === "navigate";
}

/** Browser navigation to checkout that cannot run: send the visitor to a real page. */
function checkoutUnavailableRedirect() {
  return new Response(null, { status: 302, headers: { location: "/pricing/?checkout=unavailable" } });
}

async function payCheckout(request, env, url) {
  const navigation = isBrowserNavigation(request);
  if (!hasStripe(env)) return navigation ? checkoutUnavailableRedirect() : json({ error: "stripe_not_connected" }, 503);
  if (!env.DB) return navigation ? checkoutUnavailableRedirect() : json({ error: "db_unbound" }, 503);
  const plan = url.searchParams.get("plan") || "pro";
  const catalog = PLAN_CATALOG[plan];
  if (!catalog) return json({ error: "unknown_plan" }, 404);
  const priceId = env[priceVar(plan)];
  if (!priceId) return navigation ? checkoutUnavailableRedirect() : json({ error: "missing_price" }, 503);
  const key = env.SHIPSITE_ENVIRONMENT === "production" ? env.PAYMENT_SECRET_KEY : env.PAYMENT_TEST_SECRET_KEY || env.PAYMENT_SECRET_KEY;
  const origin = url.origin;
  // Persist the opaque order before the redirect, bound to the buyer's session
  // cookie (a signed-in sid or the guest sid), the project, the tier, the
  // period, the approved amount and the currency. The webhook matches this
  // exact row before it grants anything.
  const cookieSid = (request.headers.get("cookie") || "").match(/(?:^|;\s*)sid=([^;]+)/);
  let sessionId = cookieSid ? decodeURIComponent(cookieSid[1]) : "";
  let generatedSid = false;
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(sessionId)) {
    sessionId = `g_${crypto.randomUUID().replace(/-/g, "")}`;
    generatedSid = true;
  }
  const reference = `ord_${crypto.randomUUID().replace(/-/g, "")}`;
  await env.DB.prepare(
    "INSERT INTO orders (id, session_id, plan, period, amount_usd, currency, status, provider, provider_order_id, created_at) VALUES (?, ?, ?, ?, ?, ?, 'pending', 'stripe', '', ?)",
  ).bind(reference, sessionId, plan, catalog.period, catalog.amount_usd, "usd", new Date().toISOString()).run();
  await recordPayEvent(env, "checkout_started", {
    provider: "stripe",
    order_id: reference,
    tier: catalog.tier,
    period: catalog.period,
    amount_usd: catalog.amount_usd,
  });
  const form = new URLSearchParams({
    mode: catalog.mode,
    "line_items[0][price]": priceId,
    "line_items[0][quantity]": "1",
    success_url: `${origin}/api/pay/return?plan=${encodeURIComponent(plan)}&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}/pricing/?checkout=cancelled`,
    "client_reference_id": reference,
    "metadata[shipsite_project_id]": env.SHIPSITE_PROJECT_ID || "",
    "metadata[plan]": plan,
    "metadata[reference]": reference,
    "metadata[period]": catalog.period,
  });
  // The intro offer is the platform's own way: a promotion code restricted to
  // a first-time transaction, so it discounts exactly one first billing period
  // and Stripe refuses it for a customer who has paid before.
  const promo = catalog.introVar ? env[catalog.introVar] : "";
  if (promo) form.set("discounts[0][promotion_code]", promo);
  let res;
  try {
    res = await fetch("https://api.stripe.com/v1/checkout/sessions", {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    });
  } catch {
    return navigation ? checkoutUnavailableRedirect() : json({ error: "stripe_not_connected" }, 503);
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.url) return navigation ? checkoutUnavailableRedirect() : json({ error: "stripe_not_connected" }, 503);
  // Carry the guest session to the return so the order stays bound to the buyer.
  const headers = { location: data.url };
  if (generatedSid) headers["set-cookie"] = sessionCookie(sessionId, 30 * 24 * 3600);
  return new Response(null, { status: 303, headers });
}

export async function handleApi(request, env, ctx) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (!path.startsWith("/api/")) return null;
  const method = request.method.toUpperCase();

  if (path === "/api/auth/config" && method === "GET") {
    return json({ sign_in_ready: hasGoogle(env) });
  }
  if (path === "/api/auth/google/start" && method === "GET") {
    if (!hasGoogle(env)) {
      if ((request.headers.get("accept") || "").includes("text/html")) {
        return redirect("/?sign_in=google_auth_not_configured");
      }
      return json({ error: "google_auth_not_configured" }, 409);
    }
    const redirectUri = `${url.origin}/api/auth/google/callback`;
    return redirect(
      `https://accounts.google.com/o/oauth2/v2/auth?response_type=code&client_id=${encodeURIComponent(env.GOOGLE_CLIENT_ID)}&redirect_uri=${encodeURIComponent(redirectUri)}&scope=${encodeURIComponent("openid email profile")}`,
    );
  }
  if (path === "/api/auth/google/callback" && method === "GET") {
    const code = url.searchParams.get("code");
    if (!hasGoogle(env) || !code || !env.DB) return redirect("/");
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: env.GOOGLE_CLIENT_ID,
        client_secret: env.GOOGLE_CLIENT_SECRET,
        redirect_uri: `${url.origin}/api/auth/google/callback`,
        grant_type: "authorization_code",
      }).toString(),
    });
    const token = await tokenRes.json();
    if (!token.access_token) return redirect("/?sign_in=google_auth_failed");
    const infoRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { authorization: `Bearer ${token.access_token}` },
    });
    const info = await infoRes.json();
    const sid = crypto.randomUUID();
    const expires = new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString();
    await env.DB.prepare("INSERT INTO sessions (id, google_sub, email, expires_at) VALUES (?, ?, ?, ?)")
      .bind(sid, String(info.sub || ""), String(info.email || ""), expires).run();
    return new Response(null, {
      status: 302,
      headers: { location: "/", "set-cookie": sessionCookie(sid, 30 * 24 * 3600) },
    });
  }
  if (path === "/api/auth/me" && method === "GET") {
    const session = await readSession(request, env);
    if (!session) return json({ error: "unauthenticated" }, 401);
    return json({ user: { email: session.email, sub: session.google_sub } });
  }
  if (path === "/api/auth/logout" && method === "POST") {
    const session = await readSession(request, env);
    if (session && env.DB) await env.DB.prepare("DELETE FROM sessions WHERE id = ?").bind(session.id).run();
    return new Response(null, { status: 204, headers: { "set-cookie": `${SESSION_COOKIE}=; Path=/; Max-Age=0` } });
  }
  if (path === "/api/pay/checkout" && method === "GET") {
    return payCheckout(request, env, url);
  }
  if (path === "/api/pay/portal" && method === "GET") {
    return payPortal(request, env, url);
  }
  if (path === "/api/pay/return" && method === "GET") {
    return payReturn(request, env, url);
  }
  if (path === "/api/pay/plan" && method === "GET") {
    return payPlan(request, env);
  }
  if (path === "/api/pay/status" && method === "GET") {
    return payStatus(env);
  }
  if (path === "/api/pay/webhook" && method === "POST") {
    const payload = await request.text();
    const sig = request.headers.get("stripe-signature") || "";
    const secret = env.STRIPE_WEBHOOK_SECRET || env.PAYMENT_WEBHOOK_SECRET;
    // Always require the configured signing secret and a verified signature.
    const ok = secret ? await verifyStripeSignature(payload, sig, secret) : false;
    if (!ok) return json({ error: "invalid_signature" }, 400);
    try {
      const event = JSON.parse(payload);
      // Acknowledge unrelated notifications without side effects.
      await fulfillStripeCheckout(event, env);
      await handleStripeLifecycleEvent(event, env);
    } catch {
      return json({ error: "invalid_signature" }, 400);
    }
    return json({ received: true });
  }
  if (path === "/api/_site/contact" && method === "POST") {
    return contact(request, env);
  }
  if (path === "/api/_site/events" && method === "POST") {
    return siteEvents(request, env);
  }
  if (path === "/api/checks" && (method === "POST" || method === "GET")) {
    return savedChecks(request, env);
  }
  return json({ error: "not_found" }, 404);
}

/** /api/pay/status — what QA reads: keys bound, live/test by the key's prefix, project, prices. */
function payStatus(env) {
  const key = payKey(env);
  const live = typeof key === "string" && (key.startsWith("sk_live_") || key.startsWith("rk_live_"));
  const products = Object.keys(PLAN_CATALOG)
    .filter((plan) => env[priceVar(plan)])
    .map((plan) => ({ plan, price: env[priceVar(plan)] }));
  return json({
    keysBound: Boolean(key),
    mode: live ? "live" : "test",
    provider: env.PAYMENT_PROVIDER || "stripe",
    project: env.SHIPSITE_PROJECT_ID || null,
    products,
  });
}

/** /api/pay/plan — the signed-in buyer's tier, read from the granted plans. */
async function payPlan(request, env) {
  if (!env.DB) return json({ tier: "free" });
  const session = await readSession(request, env);
  if (!session) return json({ tier: "free" });
  const row = await env.DB.prepare(
    "SELECT plan FROM plans WHERE session_id = ? AND status = 'active' ORDER BY updated_at DESC LIMIT 1",
  ).bind(session.id).first();
  return json({ tier: row?.plan || "free" });
}

/** /api/pay/return — back from Stripe: retrieve the exact session server-side and grant. */
async function payReturn(request, env, url) {
  if (!hasStripe(env)) return redirect("/pricing/?checkout=unavailable");
  const plan = String(url.searchParams.get("plan") || "");
  const sessionId = String(url.searchParams.get("session_id") || "");
  if (!plan || !PLAN_CATALOG[plan] || !sessionId || !sessionId.startsWith("cs_")) {
    return redirect("/pricing/?checkout=return");
  }
  const res = await fetch(`https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(sessionId)}`, {
    headers: { authorization: `Bearer ${payKey(env)}` },
  });
  const obj = await res.json().catch(() => null);
  if (!res.ok || !obj || obj.object !== "checkout_session") return redirect("/pricing/?checkout=error");
  // Grant only through the same verified path the webhook uses (project, plan,
  // amount, currency, pending order, idempotent transition).
  await fulfillStripeCheckout({ type: "checkout.session.completed", data: { object: obj } }, env);
  const status = obj.payment_status === "paid" ? "paid" : obj.status === "expired" ? "expired" : "pending";
  return redirect(`/pricing/?checkout=${status}&plan=${encodeURIComponent(plan)}`);
}

/** /api/pay/portal — the Stripe billing portal for the buyer's latest paid order. */
async function payPortal(request, env, url) {
  if (!hasStripe(env)) return isBrowserNavigation(request) ? checkoutUnavailableRedirect() : json({ error: "stripe_not_connected" }, 503);
  if (!env.DB) return json({ error: "db_missing" }, 500);
  const session = await readSession(request, env);
  if (!session) return json({ error: "unauthenticated" }, 401);
  const order = await env.DB.prepare(
    "SELECT customer FROM orders WHERE session_id = ? AND status = 'paid' AND customer != '' ORDER BY created_at DESC LIMIT 1",
  ).bind(session.id).first();
  if (!order) return json({ error: "no_paid_order" }, 404);
  const origin = url.origin;
  const body = new URLSearchParams({
    customer: String(order.customer),
    return_url: `${origin}/pricing/`,
  });
  const res = await fetch("https://api.stripe.com/v1/billing_portal/sessions", {
    method: "POST",
    headers: {
      authorization: `Bearer ${payKey(env)}`,
      "content-type": "application/x-www-form-urlencoded",
    },
    body,
  });
  const obj = await res.json().catch(() => null);
  if (!res.ok || !obj?.url)
    return isBrowserNavigation(request) ? checkoutUnavailableRedirect() : json({ error: "portal_failed" }, 502);
  return json({ url: obj.url });
}

/* ── /api/_site/events — the measurement kit's event record ──
 * One insert per browser event (owner-accounts.md "Events"). Server-only names
 * (checkout_started, purchase, refund, …) are refused: the site never lets the
 * browser report them. No cleanup here — the 90-day purge needs the owner's
 * explicit authorization and never runs as a side effect of an insert.
 */

const SERVER_ONLY_EVENTS = new Set([
  "checkout_started",
  "checkout_completed",
  "purchase",
  "refund",
  "paid_task",
  "checkout_expired",
  "payment_failed",
]);

function eventId() {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return "evt_" + Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function siteEvents(request, env) {
  if (!env.DB) {
    return json({ error: "events_db_unbound" }, 503);
  }
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid_body" }, 400);
  }
  const probe = request.headers.get("x-shipsite-probe") === "1" || Boolean(request.headers.get("x-shipsite-qa-visit"));
  const sid = typeof body?.sid === "string" && /^[0-9a-f]{16}$/.test(body.sid) ? body.sid : "";
  const batch = Array.isArray(body?.events) ? body.events : [body];
  if (batch.length === 0 || batch.length > 25) {
    return json({ error: "invalid_batch" }, 400);
  }
  const occurred = new Date().toISOString();
  const rows = [];
  for (const ev of batch) {
    const name = typeof ev?.name === "string" ? ev.name : "";
    if (SERVER_ONLY_EVENTS.has(name)) {
      return json({ error: "server_only_event", name }, 400);
    }
    if (!/^[a-z][a-z0-9_]{1,39}$/.test(name)) {
      return json({ error: "invalid_name", name }, 400);
    }
    let props = ev?.props && typeof ev.props === "object" ? ev.props : {};
    if (probe) props = { ...props, probe: 1 };
    let propsJson = JSON.stringify(props);
    if (propsJson.length > 8000) propsJson = propsJson.slice(0, 8000);
    rows.push([eventId(), name, String(ev?.path || "").slice(0, 500), propsJson, occurred, sid]);
  }
  const insert = env.DB.prepare(
    "INSERT INTO shipsite_events (id, name, path, props, occurred_at, sid) VALUES (?, ?, ?, ?, ?, ?)",
  );
  await env.DB.batch(rows.map((row) => insert.bind(...row)));
  return json({ stored: rows.length });
}
