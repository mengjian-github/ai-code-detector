// Session management for AI Code Detector. The site keeps its own sessions in D1;
// sessions are per-site, never shared with ShipSite or another site.

const SESSION_COOKIE = "sid";
const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days

export async function createSession(db, googleSub, email) {
  const id = crypto.randomUUID();
  const expires = new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString();
  await db
    .prepare("INSERT INTO sessions (id, google_sub, email, expires_at) VALUES (?, ?, ?, ?)")
    .bind(id, googleSub || "", email || "", expires)
    .run();
  return { id, email: email || "", sub: googleSub || "", expiresAt: expires };
}

export async function getSession(db, cookieHeader) {
  if (!cookieHeader || !db) return null;
  const m = cookieHeader.match(new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;]+)`));
  if (!m) return null;
  const row = await db
    .prepare("SELECT id, google_sub, email, expires_at FROM sessions WHERE id = ?")
    .bind(m[1])
    .first();
  if (!row) return null;
  if (row.expires_at && row.expires_at < new Date().toISOString()) return null;
  return { id: row.id, email: row.email || "", sub: row.google_sub || "", expiresAt: row.expires_at };
}

export async function deleteSession(db, cookieHeader) {
  if (!cookieHeader || !db) return;
  const m = cookieHeader.match(new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;]+)`));
  if (!m) return;
  await db.prepare("DELETE FROM sessions WHERE id = ?").bind(m[1]).run();
}

export function createSessionCookie(sessionId, _url) {
  return `${SESSION_COOKIE}=${sessionId}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_TTL_SECONDS}`;
}

// --- Unified shipsite_sessions (written by lib/shipsite-auth.mjs) -----------
const SHIPSITE_SESSION_COOKIE = "shipsite_session";
const SHIPSITE_HINT_COOKIE = "shipsite_session_hint";

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function getShipsiteSession(db, cookieHeader) {
  if (!cookieHeader || !db) return null;
  const m = cookieHeader.match(new RegExp(`(?:^|;\\s*)${SHIPSITE_SESSION_COOKIE}=([^;]+)`));
  if (!m) return null;
  const token = decodeURIComponent(m[1]);
  const hash = await sha256Hex(token);
  try {
    const row = await db
      .prepare("SELECT id, user_sub, user_email, expires_at FROM shipsite_sessions WHERE token_hash = ?")
      .bind(hash)
      .first();
    if (!row) return null;
    if (row.expires_at && row.expires_at < new Date().toISOString()) return null;
    return { id: row.id, sub: row.user_sub || "", email: row.user_email || "", expiresAt: row.expires_at };
  } catch {
    return null;
  }
}

export async function deleteShipsiteSession(db, cookieHeader) {
  if (!cookieHeader || !db) return;
  const m = cookieHeader.match(new RegExp(`(?:^|;\\s*)${SHIPSITE_SESSION_COOKIE}=([^;]+)`));
  if (!m) return;
  const token = decodeURIComponent(m[1]);
  const hash = await sha256Hex(token);
  try {
    await db.prepare("DELETE FROM shipsite_sessions WHERE token_hash = ?").bind(hash).run();
  } catch {
    /* table absent: nothing to revoke */
  }
}

export function clearShipsiteSessionCookies() {
  return [
    `${SHIPSITE_SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`,
    `${SHIPSITE_HINT_COOKIE}=; Path=/; Secure; SameSite=Lax; Max-Age=0`,
  ];
}
