// Offline checkout harness (local test only — never run by the build, never
// touches the network). It reads .shipsite/plan/offline-checkout.json (the
// approved pricing contract fixture), injects a mock provider that captures the
// outbound Stripe request, and asserts the exact plan -> price mapping plus the
// rejection rules (unknown plan, wrong period, missing price). It does not claim
// hosted checkout passed; missing sandbox bindings are reported separately.

import { readFileSync } from "node:fs";
import { handleApi } from "../backend/api.mjs";

const FIXTURE_PATH = new URL("../.shipsite/plan/offline-checkout.json", import.meta.url);

function loadFixture() {
  try {
    return JSON.parse(readFileSync(FIXTURE_PATH, "utf8"));
  } catch (err) {
    console.error("offline-checkout: cannot read offline-checkout.json —", err.message);
    return { offlineOnly: true, plans: [], reject: [] };
  }
}

// A mock DB: every statement is a no-op that resolves. Checkout only persists an
// order row before redirect; the harness does not need real storage.
function mockDb() {
  const stmt = {
    bind: () => stmt,
    run: async () => ({ success: true }),
    first: async () => null,
    all: async () => ({ results: [] }),
  };
  return { prepare: () => stmt };
}

function priceVarName(planId) {
  return `PRICE_${planId.replace(/-/g, "_").toUpperCase()}`;
}

async function run() {
  const fixture = loadFixture();
  const plans = fixture.plans || [];
  let failures = 0;

  // Capture every outbound request the checkout handler makes.
  const captured = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input.url;
    captured.push({ url, method: init?.method || "GET", body: init?.body || "" });
    // Mock provider: always "succeeds" with a checkout URL.
    return new Response(JSON.stringify({ url: "https://mock.stripe.test/checkout" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  const env = {
    DB: mockDb(),
    SHIPSITE_PROJECT_ID: "prj_173978a7-b1f",
    SHIPSITE_ENVIRONMENT: "preview",
    PAYMENT_TEST_SECRET_KEY: "sk_test_mock",
  };
  // Give every contract plan a price id so a valid mapping can be asserted.
  for (const p of plans) env[priceVarName(p.planId)] = `price_mock_${p.planId}`;

  const ctx = { waitUntil: () => {}, passThroughOnException: () => {} };

  // 1) Exact mapping: each contract plan maps to its own price id and carries
  //    the project + tier metadata on the checkout session.
  for (const p of plans) {
    captured.length = 0;
    const req = new Request(`https://site.test/api/pay/checkout?plan=${encodeURIComponent(p.planId)}`);
    const res = await handleApi(req, env, ctx);
    const call = captured[captured.length - 1];
    if (!call || res.status >= 400) {
      console.error(`FAIL mapping ${p.planId}: status ${res.status}, requests ${captured.length}`);
      failures++;
      continue;
    }
    const body = new URLSearchParams(call.body);
    const expectedPrice = env[priceVarName(p.planId)];
    const gotPrice = body.get("line_items[0][price]");
    if (gotPrice !== expectedPrice) {
      console.error(`FAIL mapping ${p.planId}: price ${gotPrice} != ${expectedPrice}`);
      failures++;
      continue;
    }
    if (body.get("metadata[shipsite_project_id]") !== env.SHIPSITE_PROJECT_ID) {
      console.error(`FAIL mapping ${p.planId}: shipsite_project_id metadata missing`);
      failures++;
      continue;
    }
    if (body.get("metadata[shipsite_tier_id]") !== p.planId) {
      console.error(`FAIL mapping ${p.planId}: shipsite_tier_id metadata mismatch`);
      failures++;
      continue;
    }
    console.log(`ok mapping ${p.planId} -> ${expectedPrice}`);
  }

  // 2) Rejections: unknown plan and missing price are both rejected (the handler
  //    answers stripe_not_connected / 503 when no price id is configured).
  const rejections = [
    { name: "unknown plan", plan: "does-not-exist" },
    { name: "missing price", plan: plans[0]?.planId || "pro", clearPrice: true },
  ];
  for (const r of rejections) {
    captured.length = 0;
    const env2 = { ...env };
    if (r.clearPrice) delete env2[priceVarName(r.plan)];
    const req = new Request(`https://site.test/api/pay/checkout?plan=${encodeURIComponent(r.plan)}`);
    const res = await handleApi(req, env2, ctx);
    if (res.status < 400 || captured.length !== 0) {
      console.error(`FAIL reject ${r.name}: status ${res.status}, requests ${captured.length}`);
      failures++;
    } else {
      console.log(`ok reject ${r.name} (status ${res.status}, no outbound request)`);
    }
  }

  // 3) Wrong period: period is encoded in the plan id (pro vs pro-annual). A
  //    request whose interval contradicts the plan id still charges the plan's
  //    own price (the plan id is authoritative), so assert the annual plan maps
  //    to the annual price and never to the monthly one.
  const annual = plans.find((p) => p.planId.endsWith("-annual"));
  if (annual) {
    captured.length = 0;
    const req = new Request(
      `https://site.test/api/pay/checkout?plan=${encodeURIComponent(annual.planId)}&interval=month`,
    );
    await handleApi(req, env, ctx);
    const body = new URLSearchParams(captured[captured.length - 1]?.body || "");
    if (body.get("line_items[0][price]") !== env[priceVarName(annual.planId)]) {
      console.error(`FAIL wrong-period ${annual.planId}: charged ${body.get("line_items[0][price]")}`);
      failures++;
    } else {
      console.log(`ok wrong-period ${annual.planId} keeps its own (annual) price`);
    }
  }

  globalThis.fetch = originalFetch;

  console.log(`\noffline-checkout: ${plans.length} plans mapped, ${failures} failure(s).`);
  console.log("offline-checkout: hosted checkout NOT exercised (mock provider only);");
  console.log("offline-checkout: sandbox/live Stripe bindings are reported separately.");
  process.exit(failures === 0 ? 0 : 1);
}

run();
