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

/**
 * The names a browser may report to /api/_site/events, each only when its step
 * actually happens (the measurement kit's own reports and the plan's funnel steps).
 * A name outside this list is dropped: the event store holds nothing else.
 */
const EVENT_NAMES = new Set([
  "task_start", "task_complete", "export", "cta_click",
  "checkout_started", "purchase", "sample_load",
  "similarity_start", "similarity_complete", "page_view",
]);

/** "evt_" + 16 hex. */
function eventId() {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return "evt_" + Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * POST /api/_site/events — one row per event in the site's own D1 (EVENTS_DB,
 * migrations/0001_shipsite_events.sql). Additive: this route only inserts; it
 * never deletes or cleans up (a retention cut needs its own authorization).
 */
async function siteEvents(request, env) {
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid_body" }, 400);
  }
  const name = String(body.name || "");
  if (!EVENT_NAMES.has(name)) return json({ error: "unknown_event" }, 400);
  const path = String(body.path || "").slice(0, 512);
  const sid = typeof body.sid === "string" ? body.sid.slice(0, 64) : "";
  let props = {};
  if (body.props && typeof body.props === "object" && !Array.isArray(body.props)) {
    try {
      const raw = JSON.stringify(body.props);
      if (raw.length > 4000) return json({ error: "props_too_large" }, 400);
      props = JSON.parse(raw);
    } catch {
      return json({ error: "invalid_body" }, 400);
    }
  }
  const occurredAt = new Date().toISOString();
  // EVENTS_DB is this site's own events database (owner-accounts.md, Events).
  // Never BILLING_DB's env.DB and never a preview/other-site database: with
  // only unrelated bindings the row is dropped, never written elsewhere.
  if (env.EVENTS_DB) {
    await env.EVENTS_DB.prepare(
      "INSERT INTO shipsite_events (id, name, path, props, occurred_at, sid) VALUES (?, ?, ?, ?, ?, ?)",
    ).bind(eventId(), name, path, JSON.stringify(props), occurredAt, sid).run();
  }
  // The 200 is the browser's ack; without the events binding nothing is stored,
  // and the event is never retried into another database.
  return json({ ok: true });
}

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

async function payCheckout(request, env, url) {
  if (!hasStripe(env)) return json({ error: "stripe_not_connected" }, 503);
  const plan = url.searchParams.get("plan") || "pro_monthly";
  const priceId = env[`PRICE_${plan.replace(/-/g, "_").toUpperCase()}`];
  if (!priceId) return json({ error: "stripe_not_connected" }, 503);
  const key = env.SHIPSITE_ENVIRONMENT === "production" ? env.PAYMENT_SECRET_KEY : env.PAYMENT_TEST_SECRET_KEY || env.PAYMENT_SECRET_KEY;
  const origin = url.origin;
  const form = new URLSearchParams({
    mode: "subscription",
    "line_items[0][price]": priceId,
    "line_items[0][quantity]": "1",
    success_url: `${origin}/api/pay/return?plan=${encodeURIComponent(plan)}`,
    cancel_url: `${origin}/pricing/?checkout=cancelled`,
    "metadata[shipsite_project_id]": env.SHIPSITE_PROJECT_ID || "",
    "metadata[plan]": plan,
  });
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
    try {
      const event = JSON.parse(payload);
      if (event?.type === "checkout.session.completed" && env.DB) {
        const meta = event.data?.object?.metadata ?? {};
        const orderId = `ord_${String(event.id).slice(0, 40)}`;
        await env.DB.prepare(
          "INSERT OR IGNORE INTO orders (id, session_id, plan, period, amount_usd, currency, status, provider, provider_order_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        ).bind(
          orderId,
          String(meta.session_id || "guest"),
          String(meta.plan || ""),
          String(meta.period || ""),
          Number(event.data?.object?.amount_total ?? 0) / 100,
          String(event.data?.object?.currency || "usd"),
          "paid",
          "stripe",
          String(event.id),
          new Date().toISOString(),
        ).run();
      }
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
