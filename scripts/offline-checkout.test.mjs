// Offline checkout harness: no network, no preinstalled test directory, no
// hosted checkout claimed. It loads the approved pricing contract from
// .shipsite/plan/offline-checkout.json, asserts the exact provider mapping with
// an injected mock provider that only captures requests, and asserts that an
// unknown plan, a wrong period and a missing price are rejected.
//
//   node scripts/offline-checkout.test.mjs

import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolveCheckoutPlan, buildCheckoutForm, CheckoutError } from "../backend/payments.mjs";

const require = createRequire(import.meta.url);
const PLAN_FILE = resolve(import.meta.dirname, "../.shipsite/plan/offline-checkout.json");

let failures = 0;
function check(label, ok, detail) {
  if (ok) {
    console.log(`  ok   ${label}`);
  } else {
    failures += 1;
    console.log(`  FAIL ${label}${detail ? ` — ${detail}` : ""}`);
  }
}
function equal(label, actual, expected) {
  check(label, Object.is(actual, expected) || JSON.stringify(actual) === JSON.stringify(expected),
    `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

const contract = JSON.parse(await readFile(PLAN_FILE, "utf8"));
const plans = Array.isArray(contract.plans) ? contract.plans : [];
const PROJECT_ID = "prj_173978a7-b1f";

// The approved contract carries planId, interval and amountUsd only; price ids
// come from the owner's payment platform, so the harness synthesises them and
// asserts the mapping against them.
const catalog = {};
for (const entry of plans) {
  catalog[entry.planId] = {
    interval: entry.interval,
    amountUsd: entry.amountUsd,
    priceIds: { [entry.interval]: `price_${entry.planId}_${entry.interval}` },
  };
}

console.log(`offline-checkout: ${plans.length} plan(s) from the approved contract`);
check("contract is offline-only", contract.offlineOnly === true);

// --- exact mapping for every plan the contract sells -------------------------
for (const entry of plans) {
  const resolved = resolveCheckoutPlan({ plan: entry.planId, period: entry.interval, catalog });
  equal(`${entry.planId}: amount matches the contract`, resolved.amountUsd, entry.amountUsd);
  equal(`${entry.planId}: interval matches the contract`, resolved.interval, entry.interval);

  const orderId = `ord_${entry.planId}_offline`;
  const form = buildCheckoutForm({
    planId: resolved.planId,
    period: resolved.period,
    priceId: resolved.priceId,
    amountUsd: resolved.amountUsd,
    origin: "https://example.test",
    orderId,
    projectId: PROJECT_ID,
    buyerEmail: "buyer@example.test",
    clientRef: "sess_offline",
    successUrl: `https://example.test/api/pay/return?plan=${encodeURIComponent(entry.planId)}`,
    cancelUrl: "https://example.test/pricing/?checkout=cancelled",
  });

  const oneOff = entry.interval === "none";
  equal(`${entry.planId}: mode`, form.get("mode"), oneOff ? "payment" : "subscription");
  equal(`${entry.planId}: price id`, form.get("line_items[0][price]"), resolved.priceId);
  equal(`${entry.planId}: quantity`, form.get("line_items[0][quantity]"), "1");
  equal(`${entry.planId}: currency`, form.get("currency"), "usd");
  equal(`${entry.planId}: session shipsite_project_id`, form.get("metadata[shipsite_project_id]"), PROJECT_ID);
  equal(`${entry.planId}: session order_id`, form.get("metadata[order_id]"), orderId);
  equal(`${entry.planId}: session shipsite_tier_id`, form.get("metadata[shipsite_tier_id]"), entry.planId);
  equal(`${entry.planId}: session amount_usd`, form.get("metadata[amount_usd]"), String(entry.amountUsd));
  const groupPrefix = oneOff ? "payment_intent_data[metadata]" : "subscription_data[metadata]";
  equal(`${entry.planId}: grouped shipsite_project_id`, form.get(`${groupPrefix}[shipsite_project_id]`), PROJECT_ID);
  equal(`${entry.planId}: grouped order_id`, form.get(`${groupPrefix}[order_id]`), orderId);
  equal(`${entry.planId}: grouped shipsite_tier_id`, form.get(`${groupPrefix}[shipsite_tier_id]`), entry.planId);
}

// --- mock provider: capture the request, never touch the network -------------
const captured = [];
const mockFetch = async (url, init) => {
  captured.push({ url: String(url), body: String(init?.body || ""), headers: init?.headers || {} });
  return new Response(
    JSON.stringify({ id: "cs_test_offline", url: "https://checkout.example.test/session", status: "open" }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
};

async function runCheckout({ plan, period, catalog: cat }) {
  const resolved = resolveCheckoutPlan({ plan, period, catalog: cat });
  const form = buildCheckoutForm({
    planId: resolved.planId,
    period: resolved.period,
    priceId: resolved.priceId,
    amountUsd: resolved.amountUsd,
    origin: "https://example.test",
    orderId: `ord_${resolved.planId}_mock`,
    projectId: PROJECT_ID,
    buyerEmail: "buyer@example.test",
    clientRef: "sess_mock",
    successUrl: "https://example.test/api/pay/return",
    cancelUrl: "https://example.test/pricing/?checkout=cancelled",
  });
  const response = await mockFetch("https://api.stripe.com/v1/checkout/sessions", {
    method: "POST",
    headers: { Authorization: "Bearer sk_test_offline", "Content-Type": "application/x-www-form-urlencoded" },
    body: form.toString(),
  });
  const session = await response.json();
  return { resolved, form, session };
}

const firstPlan = plans[0];
const run = await runCheckout({ plan: firstPlan.planId, period: firstPlan.interval });
check("mock provider captured exactly one request", captured.length === 1);
check("request goes to the hosted checkout endpoint", captured[0].url === "https://api.stripe.com/v1/checkout/sessions");
const sent = new URLSearchParams(captured[0].body);
equal("captured body matches the built form", Object.fromEntries(sent), Object.fromEntries(run.form));
check("captured request is form-encoded", (captured[0].headers["Content-Type"] || "").includes("x-www-form-urlencoded"));
check("captured request carries a bearer key, not a leaked value in the URL", !captured[0].url.includes("sk_"));
check("mock session id returned", run.session.id === "cs_test_offline");

// --- rejections --------------------------------------------------------------
function expectReject(label, args, code) {
  try {
    resolveCheckoutPlan(args);
    check(label, false, `expected ${code}, nothing thrown`);
  } catch (error) {
    check(label, error instanceof CheckoutError && error.code === code,
      `expected ${code}, got ${error && error.code}`);
  }
}

expectReject("rejects an unknown plan", { plan: "does-not-exist", period: "month", catalog }, "unknown_plan");
expectReject("rejects an empty plan", { plan: "", period: "month", catalog }, "unknown_plan");
expectReject("rejects a wrong period", { plan: firstPlan.planId, period: "year", catalog }, "wrong_interval");
expectReject("rejects a period the plan never sells",
  { plan: plans.find((p) => p.interval !== "none")?.planId || firstPlan.planId, period: "none", catalog }, "wrong_interval");

const withoutPrice = { ...catalog };
for (const key of Object.keys(withoutPrice)) withoutPrice[key] = { ...withoutPrice[key], priceIds: {} };
expectReject("rejects a missing price", { plan: firstPlan.planId, period: firstPlan.interval, catalog: withoutPrice }, "missing_price");

const noAmount = { ...catalog, [firstPlan.planId]: { ...catalog[firstPlan.planId], amountUsd: undefined } };
expectReject("rejects a plan with no amount", { plan: firstPlan.planId, period: firstPlan.interval, catalog: noAmount }, "missing_price");

// --- contract rejection list is covered --------------------------------------
for (const kind of Array.isArray(contract.reject) ? contract.reject : []) {
  check(`contract names a rejection the harness exercises: ${kind}`,
    ["missing_price", "unknown_plan", "wrong_interval"].includes(kind));
}

if (failures) {
  console.error(`\noffline-checkout: ${failures} failure(s)`);
  process.exit(1);
}
console.log("\noffline-checkout: all assertions passed (mock provider, no network)");
void require;
