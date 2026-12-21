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
    month: 19,
    year: 190,
    once: false,
    freeLine: "6 files a month, 2000 lines each",
    paidLine: "100 files a month, 5000 lines each, private notes, Compare Credits",
  },
  studio: {
    id: "studio",
    name: "Studio",
    month: 49,
    year: 490,
    once: false,
    freeLine: "6 files a month, 2000 lines each",
    paidLine: "Unlimited files, 10000 lines each, 5 Compare Credits monthly",
  },
};

/** Compare Credits: one-time packs, not a subscription — bought once, credited to the account. */
export const CREDIT_PACKS = {
  five: { id: "credits-5", name: "5 Compare Credits", price: 10 },
  fifty: { id: "credits-50", name: "50 Compare Credits", price: 60 },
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
  /** $9 / mo for a first month, then $19/month; cancel anytime. */
  headline: string;
  comparison: string;
};

export const ENTRY_OFFER: EntryOffer = {
  id: "pro-intro-9",
  tierId: "pro",
  button: "Start Pro for $9",
  terms: "$9 for your first month, then $19/month. Cancel anytime.",
  href: "/api/pay/checkout?plan=pro",
  headline: "$9",
  comparison: "Pro $19/mo · save $38/yr on annual",
};

/** The cheapest paid way into the contract's products (the paywall's entry offer). */
export function entryOffer(): EntryOffer {
  return ENTRY_OFFER;
}

/** The checkout link for one tier in one period (the site's own Worker, /api/pay/checkout). */
export function checkoutHref(tierId: string, period: PlanPeriod = "month"): string {
  return period === "year" ? `/api/pay/checkout?plan=${tierId}&interval=year` : `/api/pay/checkout?plan=${tierId}`;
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
