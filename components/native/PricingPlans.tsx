"use client";

import { useEffect, useState } from "react";
import { Point } from "./page-parts";
import type { PageSection } from "@/lib/content";

/**
 * The plan cards with one monthly/annual toggle. Both sets of cards stay in the
 * page's HTML — the toggle only switches which set shows — and every paid plan
 * carries its own checkout link (`data-shipsite-checkout`), so checkout charges
 * exactly the amount the card states.
 */

const PLAN_BY_TITLE: Record<string, string> = {
  Pro: "pro",
  "Pro yearly": "pro-annual",
  Studio: "studio",
  "Studio yearly": "studio-annual",
  "500 Compare Credits": "compare-pack",
};

const CTA_BY_PLAN: Record<string, string> = {
  pro: "Get Pro — $3 first month, then $5/month",
  "pro-annual": "Get Pro yearly — $50/year",
  studio: "Get Studio — $8 first month, then $12/month",
  "studio-annual": "Get Studio yearly — $120/year",
  "compare-pack": "Buy 500 credits — $9 billed once",
};

// Which billing period a card belongs to. The one-time credit pack belongs to
// both views: it has no renewal either way.
const PERIOD_BY_PLAN: Record<string, "monthly" | "yearly" | "both"> = {
  pro: "monthly",
  studio: "monthly",
  "pro-annual": "yearly",
  "studio-annual": "yearly",
  "compare-pack": "both",
};

export default function PricingPlans({ items }: { items: NonNullable<PageSection["items"]> }) {
  const [period, setPeriod] = useState<"monthly" | "yearly">("monthly");
  const [checkoutUnavailable, setCheckoutUnavailable] = useState(false);

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("checkout") === "unavailable") {
      setCheckoutUnavailable(true);
    }
  }, []);

  const cards = items
    .map((item) => ({ item, plan: PLAN_BY_TITLE[item.title] ?? "" }))
    .filter((c) => c.plan);

  return (
    <>
      <div className="ss-billing-toggle" role="group" aria-label="Billing period">
        <button
          type="button"
          className={period === "monthly" ? "ss-toggle-btn is-active" : "ss-toggle-btn"}
          aria-pressed={period === "monthly"}
          data-period="monthly"
          onClick={() => setPeriod("monthly")}
        >
          Monthly
        </button>
        <button
          type="button"
          className={period === "yearly" ? "ss-toggle-btn is-active" : "ss-toggle-btn"}
          aria-pressed={period === "yearly"}
          data-period="yearly"
          onClick={() => setPeriod("yearly")}
        >
          Yearly
        </button>
      </div>
      {checkoutUnavailable ? (
        <div className="ss-checkout-notice" role="status">
          <p>
            <strong>Online checkout is temporarily unavailable.</strong>{" "}
            Payment setup is on its way — no charge was made, and nothing was reserved. You can
            still use the free detector, and the plans here stay as listed.
          </p>
          <p>
            Try the <a href="/">free AI code detector tool</a> while you wait.
          </p>
        </div>
      ) : null}
      <div className="ss-grid ss-grid-3" data-billing-period={period}>
        {cards.map(({ item, plan }) => {
          const show = PERIOD_BY_PLAN[plan] === "both" || PERIOD_BY_PLAN[plan] === period;
          return (
            <div key={item.title} hidden={!show}>
              <Point title={item.title}>
                <p>{renderCopy(item.body)}</p>
                <a
                  className="btn btn--primary ss-plan-buy"
                  href={`/api/pay/checkout?plan=${plan}`}
                  data-shipsite-checkout=""
                  data-product={plan}
                >
                  {CTA_BY_PLAN[plan]}
                </a>
              </Point>
            </div>
          );
        })}
      </div>
    </>
  );
}


function renderCopy(value: string) {
  const text = String(value ?? "");
  const chunks = text.split(/(\*\*[^*]+\*\*|\[[^\]]+\]\([^)\s]+\))/g);
  return chunks.map((chunk, index) => {
    const bold = /^\*\*([^*]+)\*\*$/.exec(chunk);
    if (bold) return <strong key={index}>{bold[1]}</strong>;
    const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(chunk);
    if (!link) return chunk;
    const label = link[1];
    const href = link[2];
    if (href.startsWith("https://")) {
      return <a key={index} href={href} data-prose-link="" rel="nofollow noopener" target="_blank">{label}</a>;
    }
    return <a key={index} href={href} data-prose-link="">{label}</a>;
  });
}
