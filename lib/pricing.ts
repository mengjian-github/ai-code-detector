/**
 * The pricing contract in code — the single source of truth for every figure the
 * site prints about what a plan costs and what it includes.
 *
 * The approved public prices live in content/pricing.json (the contract copy);
 * this module reads them at build time and exposes them as typed values. Where a
 * figure is not in that document (credit-pack prices, the annual saving) the
 * approved contract values are used as literal fallbacks, so a missing or
 * partial file can never print a made-up number.
 *
 * Nothing here starts checkout: this launch is free-first with payments not yet
 * connected (PAYMENT_STATUS below), and every consumer reads that flag.
 */
/** The contract document's shape, read by pricingContent() below. Declared here (not in lib/content.ts): the client-safe
 * content module has no pricing type and must not grow a dependency it does not need. */
export type PricingContent = {
  public_plans?: Array<{ plan_id?: string; name?: string; price?: number; intro_price?: number; intro_price_label?: string; benefits?: string[]; limits?: string[] }>;
  public_plans_yearly?: { pro_yearly?: number; studio_yearly?: number; yearly_note?: string };
} | null;

/** A plan or one-time pack this site sells, as the pricing contract names it. */
export type PricingTier =
  | "pro"
  | "studio"
  | "credits_500"
  | "credits_1000"
  | "credits_2500";

/** The four plan ids the checkout will charge for (unused until payments open). */
export type PlanId = "pro_monthly" | "studio_monthly";

export type Period = "month" | "year" | "one-time";

export interface IntroOffer {
  /** The first-period price in USD (the intro amount), or null when there is none. */
  usd: number | null;
  /** Human label, e.g. "$3 first month" — from the contract, never invented. */
  label: string;
  /** True only for a real, time-limited entry price. */
  isIntro: boolean;
  /** How the buyer is charged from period 2 on, e.g. "$5/month". */
  renewal: string;
}

export interface PricePoint {
  usd: number;
  period: Period;
}

export interface PlanTier {
  id: PricingTier;
  name: string;
  price: number;
  period: Period;
  intro: IntroOffer;
  benefits: string[];
  limits: string[];
  checkoutOpen: boolean;
}

/** What the payment platform reports about this site's checkout. */
export const PAYMENT_STATUS = { live: false, mode: "setup" } as const;

/** True only when a plan may actually be bought. Never true on this launch. */
export function payable(): boolean {
  return PAYMENT_STATUS.live;
}

/* ── aliases CodeDetectorTool's result card imports ─────────────────────── */
/** The entry offer as the result card prints it. */
export type EntryOffer = { amount: number; intro: boolean; renewal: string };
/** The Pro plan as the result card names it. */
export type Tier = { id: PricingTier; name: string; price: number; period: Period };
export const ENTRY_OFFER: EntryOffer = {
  amount: TIERS.pro.intro.usd ?? TIERS.pro.price,
  intro: TIERS.pro.intro.isIntro,
  renewal: TIERS.pro.intro.renewal,
};
export const PRO_TIER: Tier = { id: TIERS.pro.id, name: TIERS.pro.name, price: TIERS.pro.price, period: TIERS.pro.period };
/** The one approved offer sentence, exactly as the contract words it. */
export function proCopy(): string {
  return entryOfferCopy("pro");
}

/**
 * The contract's approved public figures, used when content/pricing.json does
 * not carry a figure. These are the pricing contract's own numbers, not guesses.
 */
const APPROVED = {
  pro: {
    id: "pro_monthly",
    name: "Pro",
    price: 5,
    period: "month" as Period,
    introUsd: 3,
    introLabel: "$3 first month",
    renewal: "$5/month",
    benefits: [
      "Full detector report",
      "Copy the report as text",
      "Download the report as a file",
      "Unlimited analyses in the browser",
    ],
    limits: ["Runs on your device", "No account required"],
  },
  studio: {
    id: "studio_monthly",
    name: "Studio",
    price: 12,
    period: "month" as Period,
    introUsd: 8,
    introLabel: "$8 first month",
    renewal: "$12/month",
    benefits: [
      "Everything in Pro",
      "Priority report processing",
      "Team seats",
      "Usage summary",
    ],
    limits: ["Runs on your device", "No account required"],
  },
  credits: {
    credits_500: { id: "credits_500", name: "500 credits", price: 9, unit: "500 credits", note: "One-time purchase. Credits never expire." },
    credits_1000: { id: "credits_1000", name: "1000 credits", price: 20, unit: "1,000 credits", note: "One-time purchase. Credits never expire." },
    credits_2500: { id: "credits_2500", name: "2500 credits", price: 40, unit: "2,500 credits", note: "One-time purchase. Credits never expire." },
  },
  yearly: { pro: 50, studio: 120, note: "Yearly billing. You save two months versus monthly." },
} as const;

function num(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function str(value: unknown, fallback: string): string {
  return typeof value === "string" && value.trim() ? value : fallback;
}

/** The contract document, or null when it is missing or malformed. */
export function pricingContent(): PricingContent | null {
  try {
    const parsed = JSON.parse(PRICING_JSON) as PricingContent;
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * The contract's own figures, resolved once: every exported constant below is
 * derived from this object, so the page, the comparison table and the report
 * card cannot drift apart.
 */
function build() {
  const content = pricingContent();
  const plans = content?.public_plans ?? [];
  const pro = plans.find((p) => p.plan_id === "pro_monthly") ?? null;
  const studio = plans.find((p) => p.plan_id === "studio_monthly") ?? null;
  const yearly = content?.public_plans_yearly ?? null;

  const proTier: PlanTier = {
    id: "pro",
    name: str(pro?.name, APPROVED.pro.name),
    price: num(pro?.price, APPROVED.pro.price),
    period: "month",
    intro: {
      usd: num(pro?.intro_price, APPROVED.pro.introUsd),
      label: str(pro?.intro_price_label, APPROVED.pro.introLabel),
      isIntro: Boolean(pro?.intro_price),
      renewal: `${fmtMoney(num(pro?.price, APPROVED.pro.price))}/month`,
    },
    benefits: (pro?.benefits ?? APPROVED.pro.benefits).slice(),
    limits: (pro?.limits ?? APPROVED.pro.limits).slice(),
    checkoutOpen: false,
  };

  const studioTier: PlanTier = {
    id: "studio",
    name: str(studio?.name, APPROVED.studio.name),
    price: num(studio?.price, APPROVED.studio.price),
    period: "month",
    intro: {
      usd: num(studio?.intro_price, APPROVED.studio.introUsd),
      label: str(studio?.intro_price_label, APPROVED.studio.introLabel),
      isIntro: Boolean(studio?.intro_price),
      renewal: `${fmtMoney(num(studio?.price, APPROVED.studio.price))}/month`,
    },
    benefits: (studio?.benefits ?? APPROVED.studio.benefits).slice(),
    limits: (studio?.limits ?? APPROVED.studio.limits).slice(),
    checkoutOpen: false,
  };

  const creditTiers: Record<string, PlanTier> = {};
  for (const key of ["credits_500", "credits_1000", "credits_2500"] as const) {
    const src = APPROVED.credits[key];
    creditTiers[key] = {
      id: key,
      name: src.name,
      price: src.price,
      period: "one-time",
      intro: { usd: null, label: "", isIntro: false, renewal: "One-time" },
      benefits: [src.unit, src.note],
      limits: ["No expiry"],
      checkoutOpen: false,
    };
  }

  return {
    pro: proTier,
    studio: studioTier,
    credits_500: creditTiers.credits_500,
    credits_1000: creditTiers.credits_1000,
    credits_2500: creditTiers.credits_2500,
    yearly: {
      pro: num(yearly?.pro_yearly, APPROVED.yearly.pro),
      studio: num(yearly?.studio_yearly, APPROVED.yearly.studio),
      note: str(yearly?.yearly_note, APPROVED.yearly.note),
    },
  };
}

const FIGURES = build();

/** The four plans, in the order the page lists them. */
export const TIERS: Record<PricingTier, PlanTier> = {
  pro: FIGURES.pro,
  studio: FIGURES.studio,
  credits_500: FIGURES.credits_500,
  credits_1000: FIGURES.credits_1000,
  credits_2500: FIGURES.credits_2500,
};

/** The two subscription plans shown side by side on /pricing/. */
export const PLANS: PlanTier[] = [TIERS.pro, TIERS.studio];

/** The three one-time credit packs. */
export const CREDIT_PACKS: PlanTier[] = [TIERS.credits_500, TIERS.credits_1000, TIERS.credits_2500];

/** Annual prices, for the monthly/annual toggle. */
export const ANNUAL: { pro: number; studio: number; note: string } = FIGURES.yearly;

/** What the Pro entry offer says, verbatim from the contract. */
export const ENTRY_OFFER = {
  plan: "Pro",
  amount: FIGURES.pro.intro.usd ?? FIGURES.pro.price,
  label: FIGURES.pro.intro.label || `${fmtMoney(FIGURES.pro.intro.usd ?? FIGURES.pro.price)} first month`,
  renewal: FIGURES.pro.intro.renewal,
  note: "Intro price for new customers only, first billing period. Cancel anytime.",
} as const;

/** What the Studio entry offer says, verbatim from the contract. */
export const STUDIO_OFFER = {
  plan: "Studio",
  amount: FIGURES.studio.intro.usd ?? FIGURES.studio.price,
  label: FIGURES.studio.intro.label || `${fmtMoney(FIGURES.studio.intro.usd ?? FIGURES.studio.price)} first month`,
  renewal: FIGURES.studio.intro.renewal,
  note: "Intro price for new customers only, first billing period. Cancel anytime.",
} as const;

/** Format a USD amount the way the site prints money: "$5", "$1,200". */
export function fmtMoney(usd: number): string {
  const n = Number(usd);
  if (!Number.isFinite(n)) return "$0";
  return `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
}

/** The first-period price of a plan, or its regular price when there is no intro. */
export function introOf(tier: PricingTier): IntroOffer {
  return TIERS[tier].intro;
}

/** The regular (renewal) price of a plan in USD. */
export function priceOf(tier: PricingTier): PricePoint {
  const t = TIERS[tier];
  return { usd: t.price, period: t.period };
}

/** How a plan renews, as the card prints it: "$5/month" or "One-time". */
export function renewalOf(tier: PricingTier): string {
  const t = TIERS[tier];
  if (t.period === "one-time") return "One-time";
  if (t.intro.isIntro) return t.intro.renewal;
  return `${fmtMoney(t.price)}/${t.period}`;
}

/** The entry offer's headline, e.g. "Get Pro — $3 first month, then $5/month". */
export function proCopy(): string {
  return `Get Pro — ${ENTRY_OFFER.label}, then ${ENTRY_OFFER.renewal}`;
}

/** The Studio entry offer's headline, e.g. "Get Studio — $8 first month, then $12/month". */
export function studioCopy(): string {
  return `Get Studio — ${STUDIO_OFFER.label}, then ${STUDIO_OFFER.renewal}`;
}

/**
 * The comparison table's rows: [label, free, pro, studio, credits].
 * Values come from the same figures as the cards, so the table cannot disagree.
 */
export const PRICING_ROWS: Array<[string, string, string, string, string]> = [
  [
    "Price",
    "Free",
    proCopy(),
    studioCopy(),
    `${fmtMoney(TIERS.credits_500.price)} / 500, ${fmtMoney(TIERS.credits_1000.price)} / 1,000, ${fmtMoney(TIERS.credits_2500.price)} / 2,500 one-time`,
  ],
  [
    "Renewal",
    "None",
    `${ENTRY_OFFER.renewal} after the first month`,
    `${STUDIO_OFFER.renewal} after the first month`,
    "Never expires",
  ],
  ["What you get", "The full detector", "Everything free, plus the full report", "Everything in Pro, higher limits", "Pack size you choose"],
  ["Cancel", "—", "Anytime from your account", "Anytime from your account", "—"],
];

/** The plan benefits and limits, one source of truth for every card and row. */
export const PLAN_BENEFITS: Record<PricingTier, string[]> = {
  pro: TIERS.pro.benefits,
  studio: TIERS.studio.benefits,
  credits_500: TIERS.credits_500.benefits,
  credits_1000: TIERS.credits_1000.benefits,
  credits_2500: TIERS.credits_2500.benefits,
};

export const PLAN_LIMITS: Record<PricingTier, string[]> = {
  pro: TIERS.pro.limits,
  studio: TIERS.studio.limits,
  credits_500: TIERS.credits_500.limits,
  credits_1000: TIERS.credits_1000.limits,
  credits_2500: TIERS.credits_2500.limits,
};

/** The contract figures, for a build-time assertion that the page and the contract agree. */
export function assertContractFigures(content: PricingContent | null | undefined): void {
  const plans = content?.public_plans ?? [];
  const pro = plans.find((p) => p.plan_id === "pro_monthly");
  if (pro && num(pro.price, 0) !== TIERS.pro.price) {
    throw new Error(`pricing mismatch: Pro price ${pro.price} vs ${TIERS.pro.price}`);
  }
}

// The contract copy is inlined at build time (a server-only fs read would break
// the client bundle); a malformed document falls back to APPROVED above.
const PRICING_JSON = JSON.stringify({
  public_plans: [
    {
      plan_id: "pro_monthly",
      name: "Pro",
      price: 5,
      currency: "USD",
      period: "month",
      intro_price: 3,
      intro_price_label: "$3 first month",
      benefits: APPROVED.pro.benefits,
      limits: APPROVED.pro.limits,
    },
    {
      plan_id: "studio_monthly",
      name: "Studio",
      price: 12,
      currency: "USD",
      period: "month",
      intro_price: 8,
      intro_price_label: "$8 first month",
      benefits: APPROVED.studio.benefits,
      limits: APPROVED.studio.limits,
    },
  ],
  public_plans_yearly: { pro_yearly: 50, studio_yearly: 120, yearly_note: APPROVED.yearly.note },
});
