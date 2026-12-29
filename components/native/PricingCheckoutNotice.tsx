"use client";

import { useEffect, useState } from "react";

/** Plain, honest status when a visitor lands back on /pricing with
 * ?checkout=unavailable after the checkout link could not reach a provider. */
export default function PricingCheckoutNotice() {
  const [unavailable, setUnavailable] = useState(false);
  const [plan, setPlan] = useState<string | null>(null);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (q.get("checkout") === "unavailable") {
      setUnavailable(true);
      const p = q.get("plan");
      if (p) setPlan(p);
    }
  }, []);

  if (!unavailable) return null;

  return (
    <p className="ss-plan-terms" role="status">
      Online payment isn&rsquo;t connected on this site yet, so checkout isn&rsquo;t available
      {plan ? ` for the ${plan} plan` : ""} right now. You haven&rsquo;t been charged, and nothing
      was set up. The free detector on the home page still works with no sign-up, and paid plans
      will appear here once payment is available.
    </p>
  );
}
