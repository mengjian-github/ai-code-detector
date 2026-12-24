// Session routes for AI Code Detector. Both read the `shipsite_sessions` table
// that lib/shipsite-auth.mjs writes (id, token_hash = SHA-256 hex of the
// `shipsite_session` cookie token, user_sub, user_email, expires_at ISO), so a
// session created by the platform's sign-in is honoured by the site's own
// handlers too. The site's own tables are per-site, never shared with ShipSite
// or another site.

const SESSION_COOKIE = "shipsite_session";
const HINT_COOKIE = "shipsite_session_hint";
const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days

/** GET /api/auth/me — the signed-in state for the visitor's own session. */
export async function handleSessionMe(request, env) {
  const token = getCookie(request.headers.get("Cookie"), SESSION_COOKIE) || "";
  if (!token || !/^[A-Za-z0-9_-]{16,128}$/.test(token)) return json({ signedIn: false }, 401);
  if (!env.DB) return json({ error: "db_unavailable" }, 501);

  const tokenHash = await sha256Hex(token);
  let row;
  try {
    row = await env.DB.prepare(
      "SELECT id, user_sub, user_email, expires_at FROM shipsite_sessions WHERE token_hash = ? LIMIT 1",
    ).bind(tokenHash).first();
  } catch (error) {
    // A table the platform has not created yet is simply not a signed-in visitor.
    if (String((error && error.message) || "").includes("shipsite_sessions")) return json({ signedIn: false }, 401);
    return json({ error: "db_unavailable" }, 501);
  }
  if (!row) return json({ signedIn: false }, 401);

  const rawExpires = row.expires_at;
  const expiresMs = typeof rawExpires === "number" ? rawExpires : Date.parse(String(rawExpires || ""));
  if (!Number.isFinite(expiresMs) || expiresMs <= Date.now()) return json({ signedIn: false }, 401);

  let name = "";
  let picture = "";
  try {
    const identity = await env.DB.prepare(
      "SELECT name, picture FROM shipsite_auth_identities WHERE user_sub = ? LIMIT 1",
    ).bind(row.user_sub).first();
    if (identity) {
      name = String(identity.name || "");
      picture = String(identity.picture || "");
    }
  } catch {
    // The identity table is optional: a session without a profile still reads.
  }

  let plan = "free";
  let subscription = false;
  try {
    const entitlement = await env.DB.prepare(
      "SELECT tier FROM shipsite_plans WHERE client_ref = ? AND status = 'active' ORDER BY current_period_end DESC LIMIT 1",
    ).bind(row.id).first();
    if (entitlement && entitlement.tier) {
      plan = String(entitlement.tier);
      subscription = true;
    }
  } catch {
    // The plan table is optional: no paid plan means the free tier.
  }

  return json({ signedIn: true, user: { email: String(row.user_email || ""), name, picture }, plan, subscription }, 200);
}

/** POST /api/auth/logout — revoke the row, clear both cookies, leave the page. */
export async function handleSessionLogout(request, env) {
  const headers = new Headers({ "Cache-Control": "private, no-store", Pragma: "no-cache" });
  const token = getCookie(request.headers.get("Cookie"), SESSION_COOKIE);
  if (token && env.DB) {
    try {
      await env.DB.prepare("DELETE FROM shipsite_sessions WHERE token_hash = ?").bind(await sha256Hex(token)).run();
    } catch {
      // Best-effort cleanup: the cookies are cleared either way.
    }
  }
  headers.append("Set-Cookie", `${SESSION_COOKIE}=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0; HttpOnly; SameSite=Lax`);
  headers.append("Set-Cookie", `${HINT_COOKIE}=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0; SameSite=Lax`);

  if (wantsJson(request)) {
    headers.set("Content-Type", "application/json");
    return new Response(JSON.stringify({ ok: true, signedIn: false }), { status: 200, headers });
  }
  headers.set("Location", new URL(request.url).origin + "/");
  return new Response(null, { status: 303, headers });
}

/** Create a session row in the same shape lib/shipsite-auth.mjs writes. */
export async function createSession(db, userSub, email) {
  const id = crypto.randomUUID();
  const token = randomToken(32);
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString();
  await db
    .prepare(
      "INSERT INTO shipsite_sessions (id, token_hash, user_sub, user_email, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(id, await sha256Hex(token), userSub || "", email || "", expiresAt, new Date().toISOString())
    .run();
  return { id, token, userSub: userSub || "", email: email || "", expiresAt };
}

export async function getSession(db, cookieHeader) {
  if (!cookieHeader || !db) return null;
  const token = getCookie(cookieHeader, SESSION_COOKIE);
  if (!token) return null;
  const row = await db
    .prepare(
      "SELECT id, user_sub, user_email, expires_at FROM shipsite_sessions WHERE token_hash = ? AND expires_at > ?",
    )
    .bind(await sha256Hex(token), new Date().toISOString())
    .first();
  if (!row) return null;
  return { id: row.id, email: row.user_email || "", userSub: row.user_sub || "", expiresAt: row.expires_at };
}

export async function deleteSession(db, cookieHeader) {
  if (!cookieHeader || !db) return;
  const token = getCookie(cookieHeader, SESSION_COOKIE);
  if (!token) return;
  await db.prepare("DELETE FROM shipsite_sessions WHERE token_hash = ?").bind(await sha256Hex(token)).run();
}

/** Clear both cookies the auth module sets: the HttpOnly token and its hint. */
export function clearSessionCookies() {
  return [
    `${SESSION_COOKIE}=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0; HttpOnly; SameSite=Lax`,
    `${HINT_COOKIE}=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0; SameSite=Lax`,
  ];
}

function json(value, status) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "private, no-store", Pragma: "no-cache" },
  });
}

function wantsJson(request) {
  const mode = (request.headers.get("sec-fetch-mode") || "").toLowerCase();
  if (mode === "navigate" || mode === "nested-navigate") return false;
  const accept = (request.headers.get("accept") || "").toLowerCase();
  if (accept.includes("application/json") && !accept.includes("text/html")) return true;
  return (request.headers.get("x-requested-with") || "").toLowerCase() === "fetch";
}

function getCookie(header, name) {
  if (!header) return null;
  const match = header.match(new RegExp(`(?:^|;\\s*)${name}=([^;]*)`));
  return match ? match[1] : null;
}

function randomToken(bytes) {
  const data = crypto.getRandomValues(new Uint8Array(bytes));
  return Array.from(data, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function sha256Hex(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
