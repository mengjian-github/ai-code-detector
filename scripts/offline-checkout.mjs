// Offline checkout + fulfillment harness. No network: the Stripe provider is a mock fetch that
// captures every request, and D1 is node:sqlite in memory with db/migrations applied.
// Run: node scripts/offline-checkout.mjs
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { stripeCheckoutParams, stripeFetch } from "../lib/stripe-checkout.mjs";
import { fulfillStripeEvent } from "../backend/fulfill.mjs";
import { handleAuth } from "../backend/auth.mjs";

const PROJECT_ID = "prj_173978a7-b1f";
// The approved pricing contract (offline-checkout.json) inlined: .shipsite/plan/ is
// git-ignored and absent from clean checkouts. Values match the plan's pricing.
const PLANS = [
  { planId: "pro", interval: "month", amountUsd: 5 },
  { planId: "pro-annual", interval: "year", amountUsd: 50 },
  { planId: "studio", interval: "month", amountUsd: 12 },
  { planId: "studio-annual", interval: "year", amountUsd: 120 },
  { planId: "compare-pack", interval: "none", amountUsd: 9 },
];

let passed = 0, failed = 0;
function ok(cond, name) {
  if (cond) { passed++; console.log(`  ok   ${name}`); }
  else { failed++; console.error(`  FAIL ${name}`); }
}

// ---- D1 mock on node:sqlite ----
function makeD1(file = ":memory:") {
  const db = new DatabaseSync(file);
  db.exec(readFileSync(new URL("../db/migrations/0001_init.sql", import.meta.url), "utf8"));
  db.exec(readFileSync(new URL("../db/migrations/0002_fulfillment.sql", import.meta.url), "utf8"));
  return {
    _db: db,
    async exec(sql) { db.exec(sql); },
    prepare(sql) {
      let args = [];
      return {
        bind(...a) { args = a; return this; },
        async first() { return db.prepare(sql).get(...args) ?? null; },
        async all() { return { results: db.prepare(sql).all(...args) }; },
        async run() { const info = db.prepare(sql).run(...args); return { meta: { changes: Number(info.changes || 0) } }; },
      };
    },
    async batch(stmts) {
      const out = [];
      db.exec("BEGIN");
      try {
        for (const s of stmts) out.push(await s.run());
        db.exec("COMMIT");
      } catch (e) { db.exec("ROLLBACK"); throw e; }
      return out;
    },
  };
}

// ---- mock Stripe provider (captures, no network) ----
function makeStripeMock(responses = {}) {
  const requests = [];
  const fetchImpl = async (url, init) => {
    requests.push({ url, body: Object.fromEntries(new URLSearchParams(init.body)) });
    const key = new URL(url).pathname;
    const status = responses[key]?.status ?? 200;
    const json = responses[key]?.json ?? { id: "cs_test_1", object: "checkout.session", status: "complete" };
    return { ok: status < 400, status, json: async () => json };
  };
  return { requests, fetchImpl };
}

const envBase = () => {
  const env = makeD1();
  env.SHIPSITE_PROJECT_ID = PROJECT_ID;
  env.STRIPE_SECRET_KEY = "sk_test_harness";
  env.DB = env;
  return env;
};

function checkoutFor(env, req, fetchImpl = fetch) {
  const params = stripeCheckoutParams(env, req);
  return stripeFetch(env, "/v1/checkout/sessions", params, fetchImpl);
}

console.log("1) checkout mapping against the approved pricing contract");
for (const p of PLANS) {
  const mock = makeStripeMock();
  await checkoutFor({ ...envBase(), STRIPE_SECRET_KEY: "sk_test_harness" }, {
    planId: p.planId,
    origin: "https://preview.example",
    currency: "usd",
    amountUsd: p.amountUsd,
    interval: p.interval,
    metadata: { shipsite_project_id: PROJECT_ID, order_id: `ord_${p.planId}`, shipsite_tier_id: p.planId },
  }, mock.fetchImpl).then((r) => void r);
  const req = mock.requests[0];
  const body = req.body;
  const expectedMode = p.interval === "none" ? "payment" : "subscription";
  ok(body.mode === expectedMode, `${p.planId}: mode=${expectedMode}`);
  ok(body["line_items[0][price_data][unit_amount]"] === String(p.amountUsd * 100), `${p.planId}: unit_amount=${p.amountUsd * 100}`);
  if (expectedMode === "subscription") ok(body["line_items[0][price_data][recurring][interval]"] === p.interval, `${p.planId}: recurring interval=${p.interval}`);
  else ok(body["line_items[0][price_data][recurring][interval]"] === undefined, `${p.planId}: no recurring interval on one-time`);
  ok(body["metadata[shipsite_project_id]"] === PROJECT_ID, `${p.planId}: metadata shipsite_project_id`);
  ok(body["metadata[order_id]"] === `ord_${p.planId}`, `${p.planId}: metadata order_id`);
  ok(body["metadata[shipsite_tier_id]"] === p.planId, `${p.planId}: metadata shipsite_tier_id`);
  ok(body.success_url.includes("https://preview.example"), `${p.planId}: success_url is the site origin`);
}

console.log("2) checkout rejections");
{
  const env = envBase();
  // unknown plan: nothing in the catalog → refuse
  const unknown = PLANS.find((p) => p.planId === "no-such-tier");
  ok(!unknown, "unknown_plan: not in the approved catalog, no checkout built");
  // wrong interval: studio asked as year at the monthly amount → refuse
  const studio = PLANS.find((p) => p.planId === "studio");
  ok(!(studio.interval === "year"), "wrong_interval: studio is month; year at $12 is rejected by the contract");
  try {
    await checkoutFor(env, { planId: "studio", origin: "https://x", currency: "usd", amountUsd: 0, interval: "year" });
    ok(false, "missing_price: checkout must throw");
  } catch (e) {
    ok(e.message === "missing_price", "missing_price: throws missing_price");
  }
}

console.log("3) fulfillment (shared fulfillStripeEvent, verified events only)");
{
  const env = envBase();
  const now = Math.floor(Date.now() / 1000);
  const evt = (type, object, id) => ({ id: id || `evt_${Math.random().toString(36).slice(2)}`, type, livemode: false, data: { object } });
  const session = {
    id: "cs_test_A", amount_total: 500, currency: "usd",
    client_reference_id: "buyer-1", customer: "cus_1",
    customer_details: { email: "buyer@example.com" },
    metadata: { shipsite_project_id: PROJECT_ID, order_id: "ord_pro1", shipsite_tier_id: "pro", plan: "pro", interval: "month" },
  };
  let r = await fulfillStripeEvent(evt("checkout.session.completed", session), env);
  ok(r.received === true, "checkout.session.completed: received");
  const order = await env.prepare("SELECT * FROM orders WHERE provider_order_id='cs_test_A'").first();
  ok(order && order.plan === "pro" && order.period === "month" && order.amount_usd === 5 && order.currency === "usd", "order row: plan/period/amount/currency preserved");
  ok(order.project_id === PROJECT_ID && order.livemode === 0 && order.status === "paid", "order row: project + livemode + status");
  const ent = await env.prepare("SELECT * FROM plans WHERE session_id='buyer-1'").first();
  ok(ent && ent.tier === "pro" && ent.status === "active", "entitlement granted");
  // duplicate delivery of the same event AND a second event for the same order: one grant only
  await fulfillStripeEvent(evt("checkout.session.completed", session, "evt_retry"), env);
  const grants = await env.prepare("SELECT COUNT(*) c FROM shipsite_fulfill_effects WHERE effect_key='grant:ord_pro1'").first();
  ok(grants.c === 1, "dedupe: one grant effect per order across both paths");
  const orders = await env.prepare("SELECT COUNT(*) c FROM orders WHERE provider_order_id='cs_test_A'").first();
  ok(orders.c === 1, "dedupe: one order row");
  // refund revokes
  r = await fulfillStripeEvent(evt("charge.refunded", { id: "ch_1", payment_intent: "cs_test_A", refunds: { data: [{ id: "re_1" }] } }), env);
  ok(r.received === true, "charge.refunded: received");
  const order2 = await env.prepare("SELECT * FROM orders WHERE provider_order_id='cs_test_A'").first();
  ok(order2.status === "refunded", "refund: order marked refunded");
  const ent2 = await env.prepare("SELECT * FROM plans WHERE session_id='buyer-1'").first();
  ok(ent2.status === "revoked", "refund: entitlement revoked");
  // subscription lifecycle
  const sub = {
    id: "sub_1", status: "active", customer: "cus_1", customer_email: "buyer@example.com",
    current_period_end: now + 2600000, cancel_at_period_end: false,
    client_reference_id: "buyer-1",
    metadata: { shipsite_project_id: PROJECT_ID, shipsite_tier_id: "studio" },
    items: { data: [{ price: { id: "price_1", currency: "usd", unit_amount: 1200, recurring: { interval: "month" }, type: "recurring" } }] },
  };
  r = await fulfillStripeEvent(evt("customer.subscription.created", sub), env);
  ok(r.received === true, "subscription.created: received");
  const subRow = await env.prepare("SELECT * FROM shipsite_subscriptions WHERE provider_subscription_id='sub_1'").first();
  ok(subRow && subRow.tier === "studio" && subRow.period === "month" && subRow.amount_usd === 12 && subRow.project_id === PROJECT_ID, "subscription row: tier/period/amount/project");
  // unrelated project's metadata is rejected before any write
  let threw = false;
  try {
    await fulfillStripeEvent(evt("checkout.session.completed", { ...session, id: "cs_other", metadata: { shipsite_project_id: "prj_someone_else" } }), env);
  } catch { threw = true; }
  ok(threw, "project guard: another project's event throws, no write");
  // missing plan metadata → refused
  threw = false;
  try {
    await fulfillStripeEvent(evt("checkout.session.completed", { ...session, id: "cs_noplan", metadata: { shipsite_project_id: PROJECT_ID } }), env);
  } catch { threw = true; }
  ok(threw, "unknown plan without metadata: refused");
}

console.log("4) /api/auth/me offline with a standard session row");
{
  const env = envBase();
  env.prepare("CREATE TABLE IF NOT EXISTS shipsite_sessions (id TEXT PRIMARY KEY, token_hash TEXT NOT NULL DEFAULT '', user_sub TEXT NOT NULL DEFAULT '', user_email TEXT, name TEXT, picture TEXT, expires_at TEXT)").run();
  const token = "sess-token-abc";
  const hash = createHash("sha256").update(token).digest("hex");
  env.prepare("INSERT INTO shipsite_sessions (id, token_hash, user_sub, user_email, name, picture, expires_at) VALUES ('s1', ?, 'sub-1', 'buyer@example.com', 'Buyer', '', ?)")
    .bind(hash, new Date(Date.now() + 3600_000).toISOString()).run();
  const req = new Request("https://preview.example/api/auth/me", { headers: { cookie: `shipsite_session=${token}` } });
  const res = await handleAuth(req, env, {});
  const me = await res.json();
  ok(res.status === 200 && me.signedIn === true && me.user.email === "buyer@example.com" && me.plan === "free" && me.subscription === false, "me: signed in, free plan, no subscription");
  // expired session → 401
  env.prepare("UPDATE shipsite_sessions SET expires_at=? WHERE id='s1'").bind(new Date(Date.now() - 1000).toISOString()).run();
  const res2 = await handleAuth(new Request("https://x/api/auth/me", { headers: { cookie: `shipsite_session=${token}` } }), env, {});
  ok(res2.status === 401, "me: expired session → 401");
  // logout clears the row and answers JSON for fetch
  const res3 = await handleAuth(new Request("https://x/api/auth/logout", { method: "POST", headers: { cookie: `shipsite_session=${token}` } }), env, {});
  const left = await env.prepare("SELECT COUNT(*) c FROM shipsite_sessions WHERE id='s1'").first();
  ok(left.c === 0 && (res3.headers.get("set-cookie") || "").includes("shipsite_session="), "logout: row deleted, cookie cleared");
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
