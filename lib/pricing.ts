// The pricing facts, from the site's own copy (content/pricing.json, which is the approved pricing
// contract on disk) and site-config's runtime flags. Every price on the site comes from here — never a
// typed number — so the page, the checkout links and the paywall cards say the same thing.
import type { SiteConfig } from "./site-config";

export type Tier = {
  id: "free" | "pro" | "studio";
  name: string;
  /** The tier's monthly price in USD (0 for free). */
  month: number;
  /** The tier's yearly price in USD (null for the one-time Compare Credits). */
  year: number | null;
  /** True when the tier is bought once, not by the month (Compare Credits). */
  once: boolean;
  /** The tier's free allowance as its page states it (for the paywall's comparison). */
  freeLine: string;
  /** What the paid tier adds over the free plan, as the pricing page states it (contract bullets). */
  paidLine: string;
};

export type PlanPeriod = "month" | "year";

/** The three paid tiers the contract sells, with their prices exactly as the pricing page states them. */
export const TIERS: Record<"pro" | "studio", Tier> = {
  pro: {
    id: "pro",
    name: "Pro",
    month: 5,
    year: 50,
    once: false,
    freeLine: "The free tool's checks, no account",
    paidLine: "50 side-by-side comparisons a month, 30 saved records, $3 first month for new customers",
  },
  studio: {
    id: "studio",
    name: "Studio",
    month: 12,
    year: 120,
    once: false,
    freeLine: "The free tool's checks, no account",
    paidLine: "500 side-by-side comparisons a month, 365 saved records, 5 Compare Credits monthly",
  },
};

/** Compare Credits: one pack, bought once, credited to the account — never expires. */
export const CREDIT_PACKS = {
  fiveHundred: { id: "compare-pack", name: "500 Compare Credits", price: 9 },
} as const;

/** The pricing contract's entry offer: Pro first month $9, then $19/month (first-time buyers only). */
export type EntryOffer = {
  id: string;
  tierId: string;
  /** The button's words in the page's language. */
  button: string;
  /** The terms line under the button. */
  terms: string;
  href: string;
  /** $3 / mo for a first month, then $5/month; cancel anytime. */
  headline: string;
  comparison: string;
};

export const ENTRY_OFFER: EntryOffer = {
  id: "pro-intro-3",
  tierId: "pro",
  button: "Get Pro — $3 first month, then $5/month",
  terms: "$3 for your first month (new customers), then $5/month. Cancel anytime.",
  href: "/api/pay/checkout?plan=pro",
  headline: "$3",
  comparison: "Pro $5/mo · $50/yr on annual",
};

/** The cheapest paid way into the contract's products (the paywall's entry offer). */
export function entryOffer(): EntryOffer {
  return ENTRY_OFFER;
}

/** The checkout link for one tier in one period (the site's own Worker, /api/pay/checkout). */
export function checkoutHref(tierId: string, period: PlanPeriod = "month"): string {
  const plan = period === "year" ? `${tierId}-annual` : tierId;
  return `/api/pay/checkout?plan=${plan}`;
}

/** One paid control's marks: checkout target, product, the selling funnel's CTA, moment and offer. */
export function checkoutMarks(tierId: string, moment: string, period: PlanPeriod = "month") {
  return {
    href: checkoutHref(tierId, period),
    "data-shipsite-checkout": "",
    "data-product": tierId,
    "data-shipsite-cta": "",
    "data-shipsite-moment": moment,
    "data-shipsite-offer": tierId === "pro" ? ENTRY_OFFER.id : `${tierId}-${period}`,
  } as const;
}

/** What checkout charges for a tier in a period, exactly as the page shows it (0 for free). */
export function priceOf(tier: Tier, period: PlanPeriod): number | null {
  if (tier.once) return tier.month;
  return period === "year" ? tier.year : tier.month;
}

/** The paid tiers, cheapest first — the paywall's comparison line. */
export function paidTiers(): Tier[] {
  return [TIERS.pro, TIERS.studio];
}

/** Whether this build sells at all (release authority, from site-config). */
export function salesEnabled(config: SiteConfig): boolean {
  return config.publicSalesAllowed !== false;
}
