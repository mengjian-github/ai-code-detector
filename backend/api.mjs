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

// A visitor who opens a link by clicking (address bar, an anchor) gets a page
// or a redirect, never a raw JSON error; the page's own fetch calls keep JSON.
function isBrowserNavigation(request) {
  const accept = request.headers.get("accept") || "";
  const mode = (request.headers.get("sec-fetch-mode") || "").toLowerCase();
  return accept.includes("text/html") || mode === "navigate";
}

const SESSION_COOKIE = "sid";

import { unifiedBrokerConfig } from "../lib/shipsite-auth.mjs";

function hasGoogle(env) {
  // Sign-in is ready either with this site's own Google client or through the
  // platform's unified broker (the pair lib/shipsite-auth.mjs serves /api/auth with).
  return Boolean((env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) || unifiedBrokerConfig(env));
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

// The plans the checkout can sell, keyed by tier id as the pricing page's
// checkout links use it (content/pricing.json; the page's prices win).
// intro.couponVar names a promotion-code var (first-time-customer only,
// first period only); the order is recorded at the amount the buyer is charged.
const PLAN_CATALOG = {
  "pro": { tier: "pro", period: "monthly", amount_usd: 5, mode: "subscription", intro: { amount_usd: 3, couponVar: "PAYMENT_COUPON_PRO" } },
  "pro-annual": { tier: "pro", period: "yearly", amount_usd: 50, mode: "subscription" },
  "studio": { tier: "studio", period: "monthly", amount_usd: 12, mode: "subscription", intro: { amount_usd: 8, couponVar: "PAYMENT_COUPON_STUDIO" } },
  "studio-annual": { tier: "studio", period: "yearly", amount_usd: 120, mode: "subscription" },
  "compare-pack": { tier: "compare-pack", period: "once", amount_usd: 9, mode: "payment" },
};

/* ── Shared, verified fulfillment ──────────────────────────────────────────────
 * One grant path for the direct /api/pay/webhook handler, the platform relay
 * and the /api/pay/return retrieval. It grants only when every check holds: a
 * real paid status (no_payment_required is never cash), a local pending order
 * persisted before checkout by payCheckout, the same project, plan, amount and
 * currency, and an idempotent transition from pending to paid keyed on the
 * order row. Any mismatch, unknown order or duplicate callback grants nothing.
 */
export async function fulfillStripeCheckout(event, env) {
  if (!env.DB) return false;
  if (!event || typeof event !== "object") return true;
  if (!["checkout.session.completed", "checkout.session.async_payment_succeeded"].includes(event.type)) return true;
  return grantPaidSession(event.data?.object || {}, env, String(event.id || ""));
}

// Retrieves the exact original checkout server-side with the site's own key
// and grants it when it matches the saved order (the return path, which does
// not rely on a webhook).
async function retrieveAndGrant(sessionId, env) {
  const key = env.SHIPSITE_ENVIRONMENT === "production" ? env.PAYMENT_SECRET_KEY : env.PAYMENT_TEST_SECRET_KEY || env.PAYMENT_SECRET_KEY;
  const res = await fetch(`https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(sessionId)}`, {
    headers: { authorization: `Bearer ${key}` },
  });
  if (!res.ok) return null;
  const session = await res.json();
  if (String(session.client_reference_id || session.metadata?.reference || "") === "" ) return null;
  return session;
}

async function grantPaidSession(obj, env, eventIdStr) {
  if (!env.DB) return false;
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
  if (String(meta.plan || meta.shipsite_tier_id || order.plan) !== order.plan) return true;
  if (typeof obj.livemode === "boolean" && obj.livemode !== (env.SHIPSITE_ENVIRONMENT === "production")) return true;
  const expectedPrice = env[`PRICE_${String(order.plan).replace(/-/g, "_").toUpperCase()}`];
  if (meta.price_id && expectedPrice && String(meta.price_id) !== String(expectedPrice)) return true;
  if (!order.session_id) return true;
  if (Math.round(Number(obj.amount_total ?? -1)) !== Math.round(order.amount_usd * 100)) return true;
  if (String(obj.currency || "").toLowerCase() !== String(order.currency).toLowerCase()) return true;
  // Idempotent: only the callback that moves the row out of pending grants.
  const paid = await env.DB.prepare(
    "UPDATE orders SET status = 'paid', provider_order_id = ? WHERE id = ? AND status = 'pending'",
  ).bind(String(obj.id || eventIdStr), order.id).run();
  if (!paid?.meta?.changes) return true; // duplicate / concurrent callback
  await env.DB.prepare(
    "INSERT INTO plans (session_id, tier, status, updated_at) VALUES (?, ?, 'active', ?) ON CONFLICT(session_id) DO UPDATE SET tier = excluded.tier, status = 'active', updated_at = excluded.updated_at",
  ).bind(order.session_id, catalog.tier, new Date().toISOString()).run();
  return true;
}

// --- Stripe webhook signature verification (v1 scheme) -----------------------
async function verifyStripeSignature(payload, header, secret) {
  if (!header || !secret) return false;
  const parts = Object.fromEntries(
    header.split(",").map((p) => p.split("=").map((s) => s.trim())).filter((kv) => kv.length === 2),
  );
  if (!parts.t || !parts.v1) return false;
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
  // Server-only trial_task settlement (the one job completion with server
  // evidence: this Worker verified the session and stored the record).
  // Never allowed to fail the save.
  try {
    const summaryEmpty = !body.summary || !JSON.stringify(body.summary).trim() || JSON.stringify(body.summary) === "{}";
    const { settleTrialTask, accountAccess } = await import("./trial-task.mjs");
    await settleTrialTask(env, {
      sessionId: session.id,
      jobId: id,
      access: await accountAccess(env, session.id),
      outcome: summaryEmpty ? "error" : "ok",
      costMicros: 0, // jobs run in the visitor's browser: no paid compute, incl. retries
    });
  } catch {}
  return json({ saved: true, id }, 201);
}

async function payCheckout(request, env, url) {
  if (!hasStripe(env) || !env.DB) {
    if (isBrowserNavigation(request)) return redirect("/pricing/?checkout=unavailable");
    return json({ error: hasStripe(env) ? "db_unbound" : "stripe_not_connected" }, 503);
  }
  const plan = url.searchParams.get("plan") || "";
  const catalog = PLAN_CATALOG[plan];
  const priceId = catalog ? env[`PRICE_${plan.replace(/-/g, "_").toUpperCase()}`] : null;
  if (!catalog) {
    if (isBrowserNavigation(request)) return redirect("/pricing/?checkout=unavailable");
    return json({ error: "unknown_plan" }, 400);
  }
  if (!priceId) {
    if (isBrowserNavigation(request)) return redirect("/pricing/?checkout=unavailable");
    return json({ error: "price_not_configured" }, 503);
  }
  // The intro offer is the page's first-period price: charge that amount and
  // record the order at it, so fulfillment matches what the buyer was charged.
  const coupon = catalog.intro ? env[catalog.intro.couponVar] : null;
  const amountUsd = coupon ? catalog.intro.amount_usd : catalog.amount_usd;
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
  ).bind(reference, sessionId, plan, catalog.period, amountUsd, "usd", new Date().toISOString()).run();
  const form = new URLSearchParams({
    mode: catalog.mode,
    "line_items[0][price]": priceId,
    "line_items[0][quantity]": "1",
    success_url: `${origin}/api/pay/return?plan=${encodeURIComponent(plan)}`,
    cancel_url: `${origin}/pricing/?checkout=cancelled`,
    "client_reference_id": reference,
    "metadata[shipsite_project_id]": env.SHIPSITE_PROJECT_ID || "",
    "metadata[plan]": plan,
    "metadata[reference]": reference,
    "metadata[period]": catalog.period,
    "metadata[amount_usd]": String(amountUsd),
    "metadata[order_id]": reference,
    "metadata[shipsite_tier_id]": plan,
    "metadata[price_id]": priceId,
  });
  const childMeta = catalog.mode === "subscription" ? "subscription_data[metadata]" : "payment_intent_data[metadata]";
  for (const [k, v] of [
    ["shipsite_project_id", env.SHIPSITE_PROJECT_ID || ""],
    ["shipsite_tier_id", plan],
    ["plan", plan],
    ["reference", reference],
    ["order_id", reference],
    ["price_id", priceId],
  ]) form.set(`${childMeta}[${k}]`, v);
  // Keep the session id on the success URL so /api/pay/return can retrieve
  // and verify the exact original checkout server-side.
  form.set("success_url", `${origin}/api/pay/return?plan=${encodeURIComponent(plan)}&session_id={CHECKOUT_SESSION_ID}`);
  if (coupon) form.set("discounts[0][promotion_code]", coupon);
  const res = await fetch("https://api.stripe.com/v1/checkout/sessions", {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/x-www-form-urlencoded" },
    body: form.toString(),
  });
  const data = await res.json();
  if (!res.ok || !data.url) {
    if (isBrowserNavigation(request)) return redirect("/pricing/?checkout=unavailable");
    return json({ error: "stripe_not_connected" }, 503);
  }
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
    const returnToRaw = url.searchParams.get("returnTo") || "";
    const returnTo = returnToRaw.startsWith("/") && !returnToRaw.startsWith("//") ? returnToRaw : "/";
    const redirectUri = `${url.origin}/api/auth/google/callback`;
    return redirect(
      `https://accounts.google.com/o/oauth2/v2/auth?response_type=code&client_id=${encodeURIComponent(env.GOOGLE_CLIENT_ID)}&redirect_uri=${encodeURIComponent(redirectUri)}&scope=${encodeURIComponent("openid email profile")}&state=${encodeURIComponent(returnTo)}`,
    );
  }
  if (path === "/api/auth/google/callback" && method === "GET") {
    const stateRaw = url.searchParams.get("state") || "";
    const returnTo = stateRaw.startsWith("/") && !stateRaw.startsWith("//") ? stateRaw : "/";
    const code = url.searchParams.get("code");
    if (!hasGoogle(env) || !code || !env.DB) return redirect(returnTo);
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
    if (!token.access_token) return redirect(returnTo + (returnTo.includes("?") ? "&" : "?") + "sign_in=google_auth_failed");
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
      headers: { location: returnTo, "set-cookie": sessionCookie(sid, 30 * 24 * 3600) },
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
  if (path === "/api/pay/status" && method === "GET") {
    // What the checkout can charge with right now (owner-accounts.md).
    const key = env.SHIPSITE_ENVIRONMENT === "production" ? env.PAYMENT_SECRET_KEY : env.PAYMENT_TEST_SECRET_KEY || env.PAYMENT_SECRET_KEY;
    return json({
      keysBound: Boolean(key),
      mode: /^sk_live_|^rk_live_/.test(String(key || "")) ? "live" : "test",
      project: env.SHIPSITE_PROJECT_ID || "",
      products: Object.keys(PLAN_CATALOG).filter((id) => env[`PRICE_${id.replace(/-/g, "_").toUpperCase()}`]),
    });
  }
  if (path === "/api/pay/checkout" && method === "GET") {
    return payCheckout(request, env, url);
  }
  if (path === "/api/pay/portal" && method === "GET") {
    // A browser opening the link never sees a raw JSON error: it is redirected
    // to sign-in or back to pricing; the page's own fetch calls keep JSON.
    const browserNav = isBrowserNavigation(request)
      || (request.headers.get("x-requested-with") !== "fetch" && !(request.headers.get("accept") || "").includes("application/json"));
    let session = null;
    if (env.DB) {
      try {
        session = await readSession(request, env);
      } catch {
        session = null; // a DB hiccup never becomes a 500/503
      }
    }
    if (!session) {
      if (browserNav) return redirect("/api/auth/google/start?returnTo=" + encodeURIComponent("/api/pay/portal"));
      return json({ error: "unauthenticated" }, 401);
    }
    if (!hasStripe(env)) {
      if (browserNav) return redirect("/pricing/?manage=unavailable");
      return json({ error: "stripe_not_connected" }, 503);
    }
    try {
      const key = env.SHIPSITE_ENVIRONMENT === "production" ? env.PAYMENT_SECRET_KEY : env.PAYMENT_TEST_SECRET_KEY || env.PAYMENT_SECRET_KEY;
      let customerId = "";
      const rows = await env.DB.prepare(
        "SELECT provider_order_id FROM orders WHERE session_id = ? AND status = 'paid' ORDER BY created_at DESC LIMIT 5",
      ).bind(session.id).all();
      const checkoutIds = (rows?.results || []).map((r) => String(r.provider_order_id || "")).filter((id) => id.startsWith("cs_"));
      for (const csId of checkoutIds) {
        const res = await fetch(`https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(csId)}`, {
          headers: { authorization: `Bearer ${key}` },
        });
        if (res.ok) {
          const cs = await res.json();
          if (typeof cs.customer === "string" && cs.customer.startsWith("cus_")) { customerId = cs.customer; break; }
        }
      }
      if (customerId) {
        const form = new URLSearchParams({ customer: customerId, return_url: `${url.origin}/pricing/` });
        const portalRes = await fetch("https://api.stripe.com/v1/billing_portal/sessions", {
          method: "POST",
          headers: { authorization: `Bearer ${key}`, "content-type": "application/x-www-form-urlencoded" },
          body: form.toString(),
        });
        if (portalRes.ok) {
          const portal = await portalRes.json();
          if (portal.url) return redirect(portal.url);
        }
      }
    } catch {
      // fall through to the safe answers below
    }
    if (browserNav) return redirect("/pricing/?manage=unavailable");
    return json({ error: "portal_unavailable" }, 404);
  }
  if (path === "/api/pay/return" && method === "GET") {
    // Stripe appends the session id to the success URL. Retrieve that exact
    // original checkout server-side with the site's own key and grant it with
    // the same atomic, idempotent path the signed webhook uses, so fulfillment
    // never relies on a webhook arriving (a guest on the preview included).
    const sessionId = url.searchParams.get("session_id") || "";
    if (sessionId && /^cs_(test|live)_/.test(sessionId) && hasStripe(env) && env.DB) {
      try {
        const session = await retrieveAndGrant(sessionId, env);
        if (session) await grantPaidSession(session, env, `return:${sessionId}`);
      } catch {
        // fall through to the plain return redirect
      }
    }
    return redirect("/pricing/?checkout=return");
  }
  if (path === "/api/pay/restore" && method === "GET") {
    // Guest buyers get their entitlement back: the visitor signs in with the
    // Google address they paid with, and the site matches that verified email
    // to the paid checkout session — server-side, never from a return URL.
    const browserNav = isBrowserNavigation(request);
    if (!hasGoogle(env)) {
      if (browserNav) return redirect("/pricing/?restore=unavailable");
      return json({ error: "google_auth_not_configured" }, 409);
    }
    const session = env.DB ? await readSession(request, env) : null;
    if (!session || !session.email) {
      if (browserNav) return redirect("/api/auth/google/start?returnTo=" + encodeURIComponent("/api/pay/restore"));
      return json({ error: "sign_in_required" }, 401);
    }
    if (!hasStripe(env)) {
      if (browserNav) return redirect("/pricing/?restore=unavailable");
      return json({ error: "stripe_not_connected" }, 503);
    }
    const key = env.SHIPSITE_ENVIRONMENT === "production" ? env.PAYMENT_SECRET_KEY : env.PAYMENT_TEST_SECRET_KEY || env.PAYMENT_SECRET_KEY;
    const email = String(session.email).toLowerCase();
    let restored = false;
    try {
      const rows = await env.DB.prepare(
        "SELECT id, plan, amount_usd, currency FROM orders WHERE status = 'paid' AND provider_order_id LIKE 'cs_%' ORDER BY created_at DESC LIMIT 25",
      ).all();
      for (const order of rows?.results || []) {
        const res = await fetch(`https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(String(order.provider_order_id))}`, {
          headers: { authorization: `Bearer ${key}` },
        });
        if (!res.ok) continue;
        const cs = await res.json();
        // This exact original checkout: same reference, project, plan, amount.
        if (String(cs.metadata?.reference || cs.client_reference_id || "") !== String(order.id)) continue;
        if ((env.SHIPSITE_PROJECT_ID || "") && String(cs.metadata?.shipsite_project_id || "") !== String(env.SHIPSITE_PROJECT_ID)) continue;
        if (!PLAN_CATALOG[order.plan]) continue;
        if (Math.round(Number(cs.amount_total ?? -1)) !== Math.round(Number(order.amount_usd) * 100)) continue;
        if (String(cs.currency || "").toLowerCase() !== String(order.currency).toLowerCase()) continue;
        const paidEmail = String(cs.customer_details?.email || cs.customer_email || "").toLowerCase();
        if (!paidEmail || paidEmail !== email) continue;
        await env.DB.prepare(
          "INSERT INTO plans (session_id, tier, status, updated_at) VALUES (?, ?, 'active', ?) ON CONFLICT(session_id) DO UPDATE SET tier = excluded.tier, status = 'active', updated_at = excluded.updated_at",
        ).bind(session.id, PLAN_CATALOG[order.plan].tier, new Date().toISOString()).run();
        restored = true;
        break;
      }
    } catch {
      // a provider hiccup stays a safe "not found" answer, never a grant
    }
    if (browserNav) return redirect(`/pricing/?restore=${restored ? "done" : "none"}`);
    return json({ restored });
  }
  if (path === "/api/pay/plan" && method === "GET") {
    // A cookie-free visitor gets only the free plan and the public limits.
    // A buyer's tier is resolved only after their session cookie verifies.
    const session = env.DB ? await readSession(request, env) : null;
    if (!session) {
      return json({
        tier: "free",
        plan: "free",
        comparisons: "monthly",
        public: true,
        limits: { files_per_month: 6, lines_per_file: 2000, saved_records: 0 },
      });
    }
    const grant = await env.DB.prepare(
      "SELECT tier FROM plans WHERE session_id = ? AND status = 'active' LIMIT 1",
    ).bind(session.id).first();
    const tier = grant?.tier || "free";
    return json({ tier, plan: tier, comparisons: "monthly" });
  }
  if (path === "/api/pay/webhook" && method === "POST") {
    const payload = await request.text();
    const sig = request.headers.get("stripe-signature") || "";
    const secret = env.STRIPE_WEBHOOK_SECRET;
    const ok = secret ? await verifyStripeSignature(payload, sig, secret) : false;
    if (!ok) return json({ error: "invalid_signature" }, 400);
    try {
      const event = JSON.parse(payload);
      // Acknowledge unrelated notifications without side effects.
      await fulfillStripeCheckout(event, env);
    } catch {
      return json({ error: "invalid_body" }, 400);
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
  "trial_task",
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
