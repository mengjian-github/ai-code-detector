"use client";

// Per-plan paid CTAs on the pricing page. This site launches free first: sign-in
// and payments are not connected, so a paid plan stays on the page only as
// "Coming soon" text — no checkout control, no link into /api/pay. Free use
// needs no account. A later change turns the real checkout controls on.

export function PlanCta({ planName }: { tierId?: string; planName: string }) {
  return (
    <div className="ss-plan-cta">
      <p className="ss-plan-soon" role="status">
        Coming soon — {planName} goes on sale at launch. The free detector stays free.
      </p>
    </div>
  );
}

/** One paid plan's call to action: "Coming soon" while payments are off. */
export function ProCta() {
  return <PlanCta planName="Pro" />;
}

export function StudioCta() {
  return <PlanCta planName="Studio" />;
}
