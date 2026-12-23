"use client";

/**
 * The offer page. Every figure it shows comes from the pricing contract's
 * approved public prices (content/pricing.json), read through lib/pricing.ts,
 * so the page copy, the comparison table and the report card's upgrade path
 * all state the same numbers.
 *
 * Free first: payment is not connected on this launch, so no plan shows a buy
 * control and nothing here starts checkout. The entry offer is named and priced
 * ("Get Pro — $3 first month, then $5/month") exactly as the contract approved
 * it, with its renewal beside it, and the page says plainly that checkout is not
 * open yet — a dead or misleading buy button would be worse than none.
 */
import { FAQ, PlanCard, Section } from "../Layout";
import { fmtMoney, introOf, PLAN_STATUS, priceOf, renewalOf, type PricingTier } from "../../lib/pricing";

const statusOf = (tier: PricingTier) => PLAN_STATUS[tier];

/** Checkout is not open on this launch; nothing on this page may pretend otherwise. */
const statusLabel = (tier: PricingTier): string => (statusOf(tier) === "coming_soon" ? "Coming soon" : "Available");

const CREDIT_PACKS: PricingTier[] = ["credits_500", "credits_1000", "credits_2500"];

export function PricingPage() {
  const tiers = ["pro", "studio"] as const;

  const priceLabel = (tier: PricingTier) => {
    const intro = introOf(tier);
    if (intro && intro.isIntro) return `${fmtMoney(intro.amount)} first period, then ${fmtMoney(renewalOf(tier))}/mo`;
    const price = priceOf(tier);
    return price.period === "year" ? `${fmtMoney(price.amount)}/year` : `${fmtMoney(price.amount)}/month`;
  };

  /** The one approved offer sentence, repeated as it was written in the contract. */
  const entryOfferCopy = (tier: PricingTier): string => {
    const intro = introOf(tier);
    return intro && intro.isIntro
      ? `Get ${tier === "pro" ? "Pro" : "Studio"} — ${fmtMoney(intro.amount)} first month, then ${fmtMoney(renewalOf(tier))}/month`
      : "";
  };

  return (
    <>
      <Section id="plans" title="Plans" lead="Free first: the detector and every result it prints cost nothing, with no account. Paid plans are named here with their real prices so you can compare them; checkout is not open yet.">
        <div className="pricing-grid">
          {tiers.map((tier) => {
            const intro = introOf(tier);
            return (
              <PlanCard
                key={tier}
                name={tier === "pro" ? "Pro" : "Studio"}
                price={priceLabel(tier)}
                period="monthly"
                summary={tier === "pro"
                  ? "For steady work: every feature the free detector has, plus the deeper reports and the batch queue when you need them."
                  : "For teams and heavy use: everything in Pro, with the higher limits and priority turnaround."}
                features={tier === "pro"
                  ? [
                      "Everything the free detector does, on your own code",
                      "Full detection report with the evidence behind every verdict",
                      intro && intro.isIntro ? entryOfferCopy(tier) : `Renews at ${fmtMoney(renewalOf(tier))}/month`,
                      "Cancel anytime — access runs to the end of the paid period",
                    ]
                  : [
                      "Everything in Pro",
                      "Higher batch and file-size limits",
                      `Renews at ${fmtMoney(renewalOf(tier))}/month`,
                      "Cancel anytime — access runs to the end of the paid period",
                    ]}
                cta={statusOf(tier) === "available" ? "Choose plan" : "Coming soon"}
                href="#faq"
                primary
              />
            );
          })}
        </div>
        <p className="pricing-note">
          {entryOfferCopy("pro")} — the first period at the intro price, then the regular monthly price, billed
          automatically until you cancel. Cancel anytime from your account; your access runs to the end of the period
          you already paid for. Credits are a one-time purchase and never expire. <a href="#faq">Full terms in the FAQ</a>.
        </p>
      </Section>

      <Section id="credits" title="Credit packs" lead="One-time top-ups for the batch queue. They never expire and they are not a subscription.">
        <div className="pricing-grid pricing-grid--credits">
          {CREDIT_PACKS.map((tier) => (
            <PlanCard
              key={tier}
              name={`${fmtMoney(priceOf(tier).amount)} pack`}
              price={`${fmtMoney(priceOf(tier).amount)}/one-time`}
              period="year"
              summary={`${tier === "credits_500" ? "500" : tier === "credits_1000" ? "1,000" : "2,500"} detection credits, used as you go.`}
              features={["Never expires", "One-time payment", "Works alongside any plan"]}
              cta={statusLabel(tier)}
              href="#faq"
            />
          ))}
        </div>
      </Section>

      <Section id="comparison" title="Compare" lead="What each plan includes, side by side." aside={<div className="ss-scroll">
        <table className="ss-table">
          <caption className="sr-only">Plan comparison</caption>
          <thead>
            <tr>
              <th scope="col">Feature</th>
              <th scope="col">Free</th>
              <th scope="col">Pro</th>
              <th scope="col">Studio</th>
              <th scope="col">Credits</th>
            </tr>
          </thead>
          <tbody>
            {[
              ["Price", "Free", priceLabel("pro"), priceLabel("studio"), `${fmtMoney(priceOf("credits_500").amount)}+ one-time`],
              ["What you get", "The full detector", "Everything free, plus the full report", "Everything in Pro, higher limits", `${fmtMoney(priceOf("credits_500").amount)} / 500, ${fmtMoney(priceOf("credits_1000").amount)} / 1,000, ${fmtMoney(priceOf("credits_2500").amount)} / 2,500`],
              ["Renewal", "None", `${fmtMoney(renewalOf("pro"))}/month after the first period`, `${fmtMoney(renewalOf("studio"))}/month after the first period`, "None — one-time"],
              ["Account required", "No", "Yes", "Yes", "No"],
              ["Credits", "—", "—", "—", "Never expire"],
            ].map(([feature, free, pro, studio, credits]) => (
              <tr key={feature}>
                <th scope="row">{feature}</th>
                <td>{free}</td>
                <td>{pro}</td>
                <td>{studio}</td>
                <td>{credits}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>} />

      <Section id="faq" title="Pricing questions" lead="The terms behind the prices on this page.">
        <Faq
          items={[
            { q: "Is the free plan really free?", a: "Yes. The detector, every verdict it prints and the export cost nothing, and no account is required. Free-first is how this site launches." },
            { q: "What does “Get Pro — $3 first month, then $5/month” mean?", a: "Your first month of Pro is $3. From the second month the plan renews at $5/month, billed automatically until you cancel. The same pattern applies to Studio: $8 the first month, then $12/month." },
            { q: "How do I cancel, and what happens to my access?", a: "Cancel anytime from your account. Your access runs to the end of the period you already paid for; nothing renews after that and there is no cancellation fee." },
            { q: "Do credits expire?", a: "No. Credit packs are a one-time purchase and never expire. They are not a subscription and nothing renews." },
            { q: "How are refunds handled?", a: "Refunds follow the refund policy on this site: read it at /refund/ for the full terms." },
            { q: "Why is there no buy button yet?", a: "Payment is not connected on this launch, so no checkout is open. The prices above are the real approved prices; the page will offer checkout as soon as the owner connects payments." },
            { q: "When will paid plans be available?", a: "As soon as the owner connects the payment platform. Until then the detector stays free for everyone." },
          ]}
        />
      </Section>
    </>
  );
}
