// Offline /api/auth/me test: a standard shipsite_sessions row, no network and
// no platform module. It exercises the site's own session handler against a
// fake D1 that answers the three reads the handler performs.
//
//   node scripts/session-me.test.mjs

import { createHash } from "node:crypto";
import { handleSessionMe, handleSessionLogout } from "../backend/session.mjs";

let failures = 0;
function check(label, ok, detail) {
  if (ok) console.log(`  ok   ${label}`);
  else { failures += 1; console.log(`  FAIL ${label}${detail ? ` — ${detail}` : ""}`); }
}
function equal(label, actual, expected) {
  check(label, JSON.stringify(actual) === JSON.stringify(expected),
    `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

const sha256 = (value) => createHash("sha256").update(value, "utf8").digest("hex");

// A standard session row exactly as lib/shipsite-auth.mjs writes it.
const TOKEN = "sT4ndardSessionToken0123456789";
const TOKEN_HASH = sha256(TOKEN);
const SESSION_ROW = {
  id: "8f1b6c0e-0f0a-4b7c-9f3e-2a5d7c9b1e44",
  user_sub: "google|103456789012345678901",
  user_email: "dev@example.com",
  expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
};
const IDENTITY_ROW = { name: "Dev Example", picture: "https://example.com/avatar.png" };
const PLAN_ROW = { tier: "pro" };

function fakeDb({ session = SESSION_ROW, identity = IDENTITY_ROW, plan = PLAN_ROW, missing = false } = {}) {
  return {
    prepare(sql) {
      const params = [];
      const statement = {
        bind(...values) { params.push(...values); return statement; },
        async first() {
          if (sql.includes("FROM shipsite_sessions")) {
            if (missing) throw new Error("no such table: shipsite_sessions");
            return session && params[0] === TOKEN_HASH ? session : null;
          }
          if (sql.includes("FROM shipsite_auth_identities")) return identity || null;
          if (sql.includes("FROM shipsite_plans")) return plan || null;
          return null;
        },
        async run() { return { success: true, meta: { changes: 1 } }; },
        async all() { return { results: [] }; },
      };
      return statement;
    },
  };
}

const jsonRequest = (path, headers = {}) =>
  new Request(`https://example.test${path}`, { headers: { Accept: "application/json", ...headers } });

console.log("session /api/auth/me offline");

// Signed in with an active entitlement.
{
  const res = await handleSessionMe(jsonRequest("/api/auth/me", { Cookie: `shipsite_session=${TOKEN}` }), { DB: fakeDb() });
  equal("status", res.status, 200);
  const body = await res.json();
  equal("signedIn", body.signedIn, true);
  equal("user.email", body.user?.email, SESSION_ROW.user_email);
  equal("user.name", body.user?.name, IDENTITY_ROW.name);
  equal("user.picture", body.user?.picture, IDENTITY_ROW.picture);
  equal("plan", body.plan, "pro");
  equal("subscription", body.subscription, true);
}

// Signed in, no entitlement: free, subscription false.
{
  const res = await handleSessionMe(jsonRequest("/api/auth/me", { Cookie: `shipsite_session=${TOKEN}` }), { DB: fakeDb({ plan: null }) });
  const body = await res.json();
  equal("plan falls back to free", body.plan, "free");
  equal("subscription false without an entitlement", body.subscription, false);
}

// No cookie.
{
  const res = await handleSessionMe(jsonRequest("/api/auth/me"), { DB: fakeDb() });
  equal("401 without a session cookie", res.status, 401);
  equal("signedIn false", (await res.json()).signedIn, false);
}

// Unknown token.
{
  const res = await handleSessionMe(jsonRequest("/api/auth/me", { Cookie: "shipsite_session=unknownTokenValue123456789" }), { DB: fakeDb() });
  equal("401 for an unknown token", res.status, 401);
}

// Expired session.
{
  const expired = { ...SESSION_ROW, expires_at: new Date(Date.now() - 1000).toISOString() };
  const res = await handleSessionMe(jsonRequest("/api/auth/me", { Cookie: `shipsite_session=${TOKEN}` }), { DB: fakeDb({ session: expired }) });
  equal("401 for an expired session", res.status, 401);
}

// Malformed token.
{
  const res = await handleSessionMe(jsonRequest("/api/auth/me", { Cookie: "shipsite_session=short" }), { DB: fakeDb() });
  equal("401 for a malformed token", res.status, 401);
}

// Table not provisioned yet: still a signed-out answer, not a 500.
{
  const res = await handleSessionMe(jsonRequest("/api/auth/me", { Cookie: `shipsite_session=${TOKEN}` }), { DB: fakeDb({ missing: true }) });
  equal("401 when the session table is absent", res.status, 401);
}

console.log("session /api/auth/logout offline");

// Browser navigation gets 303 to / and both cookies cleared.
{
  const res = await handleSessionLogout(
    new Request("https://example.test/api/auth/logout", {
      method: "POST",
      headers: { Cookie: `shipsite_session=${TOKEN}`, "Sec-Fetch-Mode": "navigate" },
    }),
    { DB: fakeDb() },
  );
  equal("303 for a browser navigation", res.status, 303);
  equal("redirects to /", res.headers.get("Location"), "https://example.test/");
  const cookies = res.headers.getSetCookie();
  check("clears shipsite_session", cookies.some((c) => c.startsWith("shipsite_session=;") || /^shipsite_session=;/.test(c)),
    cookies.join(" | "));
  check("clears shipsite_session_hint", cookies.some((c) => c.startsWith("shipsite_session_hint=")),
    cookies.join(" | "));
}

// Fetch gets JSON.
{
  const res = await handleSessionLogout(
    new Request("https://example.test/api/auth/logout", {
      method: "POST",
      headers: { Cookie: `shipsite_session=${TOKEN}`, Accept: "application/json" },
    }),
    { DB: fakeDb() },
  );
  equal("200 JSON for fetch", res.status, 200);
  const body = await res.json();
  equal("ok true", body.ok, true);
  equal("signedIn false", body.signedIn, false);
}

// Logout without a session still answers cleanly.
{
  const res = await handleSessionLogout(
    new Request("https://example.test/api/auth/logout", {
      method: "POST",
      headers: { Cookie: "shipsite_session=", Accept: "application/json" },
    }),
    { DB: fakeDb() },
  );
  equal("200 when there was no session", res.status, 200);
}

if (failures) {
  console.error(`\nsession: ${failures} failure(s)`);
  process.exit(1);
}
console.log("\nsession: all assertions passed");
