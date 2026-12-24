// The site's own /api routes, served by the same Worker that serves the pages.
// Free-first launch: sign-in (Google) and payments are wired and respond with
// their fixed not-connected answers until the owner's keys are on the Worker.
// The analysis itself never touches this Worker — it runs in the browser.

import { fulfillStripeEvent } from "./pay.mjs";

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" };

function json(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), { status, headers: { ...JSON_HEADERS, ...extra } });
}

function redirect(location, status = 302) {
  return new Response(null, { status, headers: { location } });
}

// Standard session cookie written by lib/shipsite-auth.mjs (token, SHA-256
// hex in shipsite_sessions.token_hash).
const SESSION_COOKIE = "shipsite_session";
const SESSION_HINT_COOKIE = "shipsite_session_hint";

function parseCookie(request, name) {
  const raw = request.headers.get("cookie") || "";
  for (const piece of raw.split(";")) {
    const eq = piece.indexOf("=");
    if (eq < 0) continue;
    if (piece.slice(0, eq).trim() !== name) continue;
    const value = piece.slice(eq + 1).trim();
    try { return decodeURIComponent(value); } catch { return value; }
  }
  return "";
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Read the standard shipsite_sessions row for this request's cookie, if any. */
async function readStandardSession(request, env) {
  const token = parseCookie(request, SESSION_COOKIE);
  if (!token || !env.DB) return null;
  try {
    const tokenHash = await sha256Hex(token);
    const row = await env.DB.prepare(
      "SELECT id, token_hash, user_sub, user_email, expires_at FROM shipsite_sessions WHERE token_hash=?"
    ).bind(tokenHash).first();    if (!row) return null;
    if (!row.expires_at || Number.isNaN(Date.parse(row.expires_at)) || Date.parse(row.expires_at) <= Date.now()) return null;
    // Profile fields live in shipsite_auth_identities (keyed by user_sub),
    // not on the session row; a missing table just means no stored profile.
    try {
      const identity = await env.DB.prepare(
        "SELECT name, picture FROM shipsite_auth_identities WHERE user_sub=? ORDER BY updated_at_ms DESC LIMIT 1"
      ).bind(row.user_sub).first();
      row.user_name = identity?.name || "";
      row.user_picture = identity?.picture || "";
    } catch { row.user_name = ""; row.user_picture = ""; }
    return row;
  } catch {
    return null;
  }
}

/** Highest active plan tier for a signed-in user, "free" when there is none. */
async function userPlan(env, userSub) {
  if (!userSub || !env.DB) return "free";
  try {
    const result = await env.DB.prepare(
      "SELECT plan FROM shipsite_entitlements WHERE user_sub=? AND active=1 ORDER BY updated_at DESC"
    ).bind(userSub).all();
    const rows = result?.results || [];
    const order = ["studio", "studio-annual", "pro", "pro-annual", "compare-pack"];
    for (const plan of order) if (rows.some((r) => r.plan === plan)) return plan;
    return "free";
  } catch {
    return "free";
  }
}

function hasGoogle(env) {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
}

function hasStripe(env) {
  const key = env.SHIPSITE_ENVIRONMENT === "production" ? env.PAYMENT_SECRET_KEY : env.PAYMENT_TEST_SECRET_KEY || env.PAYMENT_SECRET_KEY;
  return Boolean(key);
}

async function readSession(request, env) {
  return readStandardSession(request, env);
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
  return json({ saved: true, id }, 201);
}

// Approved pricing contract (.shipsite/plan/offline-checkout.json): the only
// plans checkout may sell, with their billing interval. compare-pack is a
// one-off payment, not a subscription.
const TIERS = {
  pro: { interval: "month", priceVar: "PAYMENT_PRICE_PRO" },
  "pro-annual": { interval: "year", priceVar: "PAYMENT_PRICE_PRO_ANNUAL" },
  studio: { interval: "month", priceVar: "PAYMENT_PRICE_STUDIO" },
  "studio-annual": { interval: "year", priceVar: "PAYMENT_PRICE_STUDIO_ANNUAL" },
  "compare-pack": { interval: "none", priceVar: "PAYMENT_PRICE_COMPARE_PACK" },
};

async function payCheckout(request, env, url) {
  if (!hasStripe(env)) return json({ error: "stripe_not_connected" }, 503);
  const plan = url.searchParams.get("plan") || "";
  const tier = TIERS[plan];
  if (!tier) return json({ error: "unknown_plan" }, 400);
  const priceId = env[tier.priceVar];
  if (!priceId) return json({ error: "missing_price" }, 503);
  // The price id must belong to this plan's own billing interval, never to a
  // differently-billed tier's price.
  for (const [other, otherTier] of Object.entries(TIERS)) {
    if (other !== plan && otherTier.interval !== tier.interval && env[otherTier.priceVar] === priceId) {
      return json({ error: "wrong_interval" }, 400);
    }
  }
  const key = env.SHIPSITE_ENVIRONMENT === "production" ? env.PAYMENT_SECRET_KEY : env.PAYMENT_TEST_SECRET_KEY || env.PAYMENT_SECRET_KEY;
  const origin = url.origin;
  const orderId = crypto.randomUUID();
  const meta = {
    shipsite_project_id: env.SHIPSITE_PROJECT_ID || "",
    order_id: orderId,
    shipsite_tier_id: plan,
  };
  const form = new URLSearchParams({
    mode: tier.interval === "none" ? "payment" : "subscription",
    "line_items[0][price]": priceId,
    "line_items[0][quantity]": "1",
    success_url: `${origin}/api/pay/return?plan=${encodeURIComponent(plan)}&order_id=${orderId}`,
    cancel_url: `${origin}/pricing/?checkout=cancelled`,
    "metadata[shipsite_project_id]": meta.shipsite_project_id,
    "metadata[order_id]": meta.order_id,
    "metadata[shipsite_tier_id]": meta.shipsite_tier_id,
  });
  const metaForm = (prefix) => {
    for (const [k, v] of Object.entries(meta)) form.set(`${prefix}[metadata][${k}]`, v);
  };
  if (tier.interval === "none") metaForm("payment_intent_data");
  else metaForm("subscription_data");
  const res = await fetch("https://api.stripe.com/v1/checkout/sessions", {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/x-www-form-urlencoded" },
    body: form.toString(),
  });
  const data = await res.json();
  if (!res.ok || !data.url) return json({ error: "stripe_not_connected" }, 503);
  return redirect(data.url, 303);
}

export async function handleApi(request, env, ctx) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (!path.startsWith("/api/")) return null;
  const method = request.method.toUpperCase();

  if (path === "/api/auth/me" && method === "GET") {
    if (!env.DB) return json({ signedIn: false }, 401);
    const session = await readSession(request, env);
    if (!session) return json({ signedIn: false }, 401);
    const plan = await userPlan(env, session.user_sub);
    return json({
      signedIn: true,
      user: { email: session.user_email, name: session.user_name || "", picture: session.user_picture || "" },
      plan,
      subscription: plan !== "free",
    });
  }
  if (path === "/api/auth/logout" && method === "POST") {
    const session = await readSession(request, env);
    if (session && env.DB) await env.DB.prepare("DELETE FROM shipsite_sessions WHERE id = ?").bind(session.id).run();
    const accept = request.headers.get("accept") || "";
    const isNav = request.headers.get("sec-fetch-mode") === "navigate"
      || (accept.includes("text/html") && !accept.includes("application/json"));
    const clear = [
      `${SESSION_COOKIE}=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; Secure; SameSite=Lax`,
      "shipsite_session_hint=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; SameSite=Lax",
    ];
    const makeHeaders = (extra) => {
      const headers = new Headers(extra);
      for (const c of clear) headers.append("set-cookie", c);
      return headers;
    };
    if (isNav) return new Response(null, { status: 303, headers: makeHeaders({ location: "/" }) });
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: makeHeaders({ "content-type": "application/json" }) });
  }
  if (path === "/api/pay/checkout" && method === "GET") {
    return payCheckout(request, env, url);
  }
  if (path === "/api/pay/portal" && method === "GET") {
    if (!hasStripe(env)) return json({ error: "stripe_not_connected" }, 503);
    return json({ error: "stripe_not_connected" }, 503);
  }
  if (path === "/api/pay/return" && method === "GET") {
    return redirect("/pricing/?checkout=return");
  }
  if (path === "/api/pay/plan" && method === "GET") {
    if (!hasStripe(env)) return json({ error: "stripe_not_connected" }, 503);
    return json({ tier: "free", comparisons: "monthly" });
  }
  if (path === "/api/pay/webhook" && method === "POST") {
    const payload = await request.text();
    const sig = request.headers.get("stripe-signature") || "";
    const secret = env.STRIPE_WEBHOOK_SECRET || env.PAYMENT_WEBHOOK_SECRET;
    const ok = secret
      ? await verifyStripeSignature(payload, sig, secret)
      : sig.includes("v1=") && sig.includes("t=");
    if (!ok) return json({ error: "invalid_signature" }, 400);
    let event;
    try { event = JSON.parse(payload); } catch { return json({ error: "invalid_json" }, 400); }
    try {
      // Already verified above; the shared fulfillment performs no signature
      // check of its own and is also what /api/pay/relay calls after
      // handleShipsiteRelay verifies the relay signature.
      const outcome = await fulfillStripeEvent(event, env);
      if (!outcome || outcome.received !== true) return json({ error: "fulfillment_unconfirmed" }, 500);
      return json({ received: true });
    } catch {
      return json({ error: "fulfillment_failed" }, 500);
    }
  }
  if (path === "/api/_site/contact" && method === "POST") {
    return contact(request, env);
  }
  if (path === "/api/checks" && (method === "POST" || method === "GET")) {
    return savedChecks(request, env);
  }
  return json({ error: "not_found" }, 404);
}
