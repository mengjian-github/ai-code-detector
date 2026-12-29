"use client";

// Per-plan paid CTAs on the pricing page. Payments are not connected yet, so the anchors keep
// their real /api/pay targets and data marks but never navigate on click: they reveal an inline
// status line instead, until the platform's own change turns checkout on.

import { useState } from "react";
import { checkoutMarks } from "@/lib/pricing";

function PendingStatus({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <p className="ss-plan-soon" role="status" id={id}>
      {children}
    </p>
  );
}

/** One paid plan's call to action: a real checkout anchor that stays put while payments are off. */
export function PlanCta({ tierId, planName }: { tierId: string; planName: string }) {
  const [pending, setPending] = useState(false);
  const marks = checkoutMarks(tierId, "pricing");
  return (
    <div className="ss-plan-cta">
      <a
        className="ss-primary"
        {...marks}
        aria-describedby={pending ? `plan-${tierId}-status` : undefined}
        onClick={(event) => {
          event.preventDefault();
          setPending(true);
        }}
      >
        Choose {planName}
      </a>
      {pending && (
        <PendingStatus id={`plan-${tierId}-status`}>
          Payments are not open yet — {planName} goes on sale at launch. The free detector stays free.
        </PendingStatus>
      )}
    </div>
  );
}

/** The subscriber's billing portal entry, also parked while billing is not connected. */
export function BillingPortal() {
  const [pending, setPending] = useState(false);
  return (
    <div className="ss-plan-portal">
      <a
        className="ss-secondary"
        href="/api/pay/portal"
        data-shipsite-billing-portal=""
        aria-describedby={pending ? "billing-portal-status" : undefined}
        onClick={(event) => {
          event.preventDefault();
          setPending(true);
        }}
      >
        Manage subscription / cancel
      </a>
      {pending && (
        <PendingStatus id="billing-portal-status">
          Billing is not connected yet — once your subscription is live, this opens the billing portal to manage or cancel it.
        </PendingStatus>
      )}
    </div>
  );
}
