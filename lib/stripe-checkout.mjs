// Shared Stripe request builder for this site's checkout. The offline harness injects a mock
// provider (a fetch), so the exact mapping can be asserted without any network access.

/** Stripe Checkout session creation. `plans` is the approved catalog: planId → {interval, amountUsd}. */
export function stripeCheckoutParams(env, req) {
  const { planId, origin, priceId, currency, amountUsd, metadata, interval } = req;
  const key = Object.assign(
    { plan: planId || "", interval: interval || "" },
    req.tier || {}
  );
  const params = new URLSearchParams();
  params.set("mode", key.interval === "none" ? "payment" : "subscription");
  params.set("success_url", `${origin}/?pay=success&plan=${encodeURIComponent(key.plan)}&interval=${encodeURIComponent(key.interval)}&session_id={CHECKOUT_SESSION_ID}`);
  params.set("cancel_url", `${origin}/?pay=cancel`);
  if (priceId) {
    params.set("line_items[0][price]", priceId);
  } else if (amountUsd > 0 && currency) {
    params.set("line_items[0][quantity]", "1");
    params.set("line_items[0][price_data][currency]", currency);
    params.set("line_items[0][price_data][unit_amount]", String(Math.round(amountUsd * 100)));
    params.set("line_items[0][price_data][product_data][name]", key.plan);
    if (params.get("mode") === "subscription") {
      params.set("line_items[0][price_data][recurring][interval]", key.interval === "year" ? "year" : "month");
    }
  } else {
    throw new Error("missing_price");
  }
  if (metadata) {
    for (const [mk, mv] of Object.entries(metadata)) {
      if (mv !== undefined && mv !== null && mv !== "") params.set(`metadata[${mk}]`, String(mv));
    }
  }
  if (interval === "year" || key.interval === "year") {
    // Annual discounts are carried by the catalog price, never by a second call.
  }
  return params;
}

/** POST a form-encoded request to Stripe with the site's own key. */
export async function stripeFetch(env, path, params, fetchImpl = fetch) {
  const key = env.STRIPE_SECRET_KEY || "";
  const res = await fetchImpl(`https://api.stripe.com${path}`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${key}`,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: params.toString(),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.error?.message || `stripe_${res.status}`);
    err.status = res.status;
    err.code = data?.error?.code || "stripe_error";
    throw err;
  }
  return data;
}
