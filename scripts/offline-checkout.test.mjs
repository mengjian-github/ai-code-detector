/**
 * Offline checkout harness — local test fixtures only, no network, no credentials.
 * The approved offline-checkout contract (.shipsite/plan/offline-checkout.json)
 * has plans: [] — so only rejection tests run here. Hosted checkout is never
 * claimed. Stripe HTTP calls are intercepted by a mock fetch that records every
 * request; an unexpected outbound call fails the test.
 *
 *   node --test scripts/offline-checkout.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import { handleApi } from "../backend/api.mjs";
import { handleShipsiteAuth } from "../lib/shipsite-auth.mjs";

const contract = JSON.parse(
  (await import("node:fs")).readFileSync(
    new URL("../.shipsite/plan/offline-checkout.json", import.meta.url),
    "utf8",
  ),
);

// The contract allows no plans: empty plans mean rejection tests only.
assert.equal(contract.offlineOnly, true, "contract must stay offline-only");
assert.ok(Array.isArray(contract.plans) && contract.plans.length === 0,
  "approved contract lists no plans: no hosted checkout may be exercised");

const calls = [];
const realFetch = globalThis.fetch;
test.beforeEach(() => {
  calls.length = 0;
  globalThis.fetch = async (input, init) => {
    calls.push({ url: String(input), init });
    throw new Error(`unexpected network call: ${String(input)}`);
  };
});
test.afterEach(() => {
  globalThis.fetch = realFetch;
});

// Local D1 stub: a queryable in-memory fixture, no Cloudflare involved.
function makeDB() {
  const orders = new Map();
  const plans = new Map();
  const sessions = new Map();
  return {
    orders,
    plans,
    sessions,
    async prepare(sql) {
      const q = sql.replace(/\s+/g, " ").trim().toLowerCase();
      return {
        bind: (...args) => ({
          async run() {
            if (q.startsWith("insert into orders")) {
              orders.set(args[0], {
                id: args[0],
                session_id: args[1],
                project: args[2],
                plan: args[3],
                amount_usd: args[4],
                currency: args[5],
                provider_order_id: args[6],
                status: args[7],
              });
            } else if (q.startsWith("insert into plans")) {
              plans.set(args[0], { session_id: args[0], tier: args[1], status: args[2] });
            }
            return { success: true };
          },
          async first() {
            if (q.startsWith("select") && q.includes("from sessions")) {
              return sessions.get(args[0]) || null;
            }
            if (q.startsWith("select") && q.includes("from orders")) {
              return orders.get(args[0]) || null;
            }
            return null;
          },
          async all() {
            return { results: [] };
          },
        }),
      };
    },
  };
}

function makeEnv() {
  return {
    SHIPSITE_PROJECT_ID: "prj_test", // auth start requires the prj_ prefix
    SHIPSITE_ENVIRONMENT: "preview",
    // No Stripe keys at all — the sandbox bindings are missing, so checkout
    // must refuse (503) rather than start anything. Reported separately.
    DB: makeDB(),
  };
}

// Env with the sign-in bridge bound (fixture values only — the real pair lives
// on the platform-managed bridge Worker and is never copied here).
function makeAuthEnv() {
  const env = makeEnv();
  env.GOOGLE_CLIENT_ID = "fixture-client-id";
  env.GOOGLE_CLIENT_SECRET = "fixture-client-secret";
  env.SHIPSITE_SIGN_IN_BROKER = "https://bridge.example.test/signin";
  env.SHIPSITE_SIGN_IN_BROKER_KEY = "fixture-broker-key";
  return env;
}

function requestFor(path) {
  return new Request(`https://preview.example.test${path}`, {
    method: "GET",
    headers: { accept: "application/json" },
  });
}

function originFor(path) {
  return new URL(`https://preview.example.test${path}`);
}

test("missing price: checkout refuses without Stripe sandbox bindings (503, no provider call)", async () => {
  const env = makeEnv();
  const res = await handleApi(requestFor("/api/pay/checkout?plan=pro"), env, originFor("/api/pay/checkout?plan=pro"));
  assert.equal(res.status, 503);
  const body = await res.json();
  assert.equal(body.error, "stripe_not_connected");
  assert.equal(calls.length, 0, "no network request may be made");
});

test("missing price: a configured plan id with no PRICE_ var maps to 503 price_not_configured", async () => {
  const env = makeEnv();
  env.PAYMENT_SECRET_KEY = "sk_test_fixture"; // local fixture value only
  const res = await handleApi(requestFor("/api/pay/checkout?plan=pro"), env, originFor("/api/pay/checkout?plan=pro"));
  assert.equal(res.status, 503);
  const body = await res.json();
  assert.equal(body.error, "price_not_configured");
  assert.equal(calls.length, 0);
});

test("unknown plan: checkout rejects an id outside the approved catalog (400)", async () => {
  const env = makeEnv();
  env.PAYMENT_SECRET_KEY = "sk_test_fixture";
  const res = await handleApi(requestFor("/api/pay/checkout?plan=ultra"), env, originFor("/api/pay/checkout?plan=ultra"));
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.equal(body.error, "unknown_plan");
  assert.equal(calls.length, 0);
});

test("wrong period: a plan id is never rewritten into another period (400)", async () => {
  const env = makeEnv();
  env.PAYMENT_SECRET_KEY = "sk_test_fixture";
  for (const bad of ["pro-yearly", "pro_monthly", "pro-annual-monthly", "pro-annua"]) {
    const res = await handleApi(requestFor(`/api/pay/checkout?plan=${bad}`), env, originFor(`/api/pay/checkout?plan=${bad}`));
    assert.equal(res.status, 400, `plan ${bad} must be rejected`);
    assert.equal(calls.length, 0);
  }
});

test("no db binding: checkout refuses rather than selling without a persisted order", async () => {
  const env = makeEnv();
  env.DB = null;
  const res = await handleApi(requestFor("/api/pay/checkout?plan=pro"), env, originFor("/api/pay/checkout?plan=pro"));
  assert.equal(res.status, 503);
  assert.equal(calls.length, 0);
});

// --- Sign-in / restore flow (fixtures only; the real broker pair is platform-managed) ---

async function dispatch(path, env, { html = false } = {}) {
  const req = new Request(`https://preview.example.test${path}`, {
    method: "GET",
    headers: { accept: html ? "text/html,application/xhtml+xml" : "application/json" },
  });
  // worker.mjs mounts handleShipsiteAuth first, then handleApi.
  const authRes = await handleShipsiteAuth(req, env, { projectId: env.SHIPSITE_PROJECT_ID });
  if (authRes) return authRes;
  return handleApi(req, env, new URL(req.url));
}

test("guest restore while signed out: browser navigation goes through Google sign-in, never granting from a return URL", async () => {
  const env = makeAuthEnv();
  const res = await dispatch("/api/pay/restore", env, { html: true });
  assert.equal(res.status, 302);
  const loc = res.headers.get("location") || "";
  assert.ok(loc.startsWith("/api/auth/google/start"), `must route through sign-in start, got ${loc}`);
  assert.ok(loc.includes("returnTo=%2Fapi%2Fpay%2Frestore"), "sign-in must return to the restore step");
  assert.equal(env.DB.plans.size, 0, "no entitlement may be granted by the redirect itself");
  assert.equal(calls.length, 0);
});

test("guest restore while signed out over JSON: 401 sign_in_required, no grant", async () => {
  const env = makeAuthEnv();
  const res = await dispatch("/api/pay/restore", env);
  assert.equal(res.status, 401);
  const body = await res.json();
  assert.equal(body.error, "sign_in_required");
  assert.equal(env.DB.plans.size, 0);
});

test("callback with no valid state cookie grants nothing (never from a return URL)", async () => {
  const env = makeAuthEnv();
  // Put a paid order in the fixture DB: even with something to restore, an
  // unverified callback must not create a plan row.
  env.DB.orders.set("cs_fixture", { id: "o1", session_id: "s1", plan: "pro", status: "paid" });
  const res = await dispatch("/api/auth/google/callback?shipsite_assertion=fixture", env);
  assert.ok(res.status >= 300, "an unverifiable callback must not answer success");
  assert.equal(env.DB.plans.size, 0, "no plan row may be written for an invalid state");
});

test("paid order with no session: /api/pay/plan stays tier free", async () => {
  const env = makeEnv();
  env.DB.orders.set("cs_fixture", { id: "o1", session_id: "guest-1", plan: "pro", status: "paid" });
  const res = await dispatch("/api/pay/plan", env);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.tier, "free", "entitlement requires a verified signed-in session");
});
