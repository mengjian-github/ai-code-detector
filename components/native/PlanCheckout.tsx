"use client";

// Per-plan paid CTAs on the pricing page. Payments are live: every tier for
// sale gets its own checkout link into the Worker's /api/pay/checkout, which
// starts the payment platform's hosted checkout for that tier. Both the
// monthly and the yearly tier carry a link — the page shows all five plans.
// The free detector stays free: no sign-in and no purchase is needed for it.

export type SalePlan = {
  tierId: string;
  planName: string;
  label: string;
};

/** The tiers the checkout sells, in the order the page lists them. */
export const SALE_PLANS: Record<string, SalePlan> = {
  pro: { tierId: "pro", planName: "Pro", label: "Get Pro — $3 first month, then $5/month" },
  "pro-annual": { tierId: "pro-annual", planName: "Pro yearly", label: "Get Pro yearly — $50/year" },
  studio: { tierId: "studio", planName: "Studio", label: "Get Studio — $8 first month, then $12/month" },
  "studio-annual": { tierId: "studio-annual", planName: "Studio yearly", label: "Get Studio yearly — $120/year" },
  "compare-pack": { tierId: "compare-pack", planName: "500 Compare Credits", label: "Buy 500 Compare Credits — $9 once" },
};

/** One paid plan's call to action: the hosted-checkout link for its tier. */
export function PlanCta({ tierId, label }: { tierId: string; label?: string }) {
  const plan = SALE_PLANS[tierId];
  if (!plan) return null;
  return (
    <div className="ss-plan-cta">
      <a
        className="ss-plan-buy"
        href={`/api/pay/checkout?plan=${plan.tierId}`}
        data-shipsite-checkout
        data-product={plan.tierId}
      >
        {label ?? plan.label}
      </a>
    </div>
  );
}

export function ProCta() {
  return <PlanCta tierId="pro" />;
}

export function StudioCta() {
  return <PlanCta tierId="studio" />;
}
