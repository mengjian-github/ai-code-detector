import type { NativeRouteProps } from "./registry";
import { PageShell } from "./PageShell";
import { Section, SectionHead, Grid, Point, MediaFigure } from "./page-parts";
import { resolveHref } from "@/lib/content";
import type { PageSection } from "@/lib/content";

/** Each plan card's title maps to the tier id its checkout link charges. */
const TIER_BY_TITLE: Record<string, string> = {
  "Pro": "pro",
  "Pro yearly": "pro-annual",
  "Studio": "studio",
  "Studio yearly": "studio-annual",
  "500 Compare Credits": "compare-pack",
};

/** Pricing: the plan cards, the comparison table and the billing FAQ.
 * Each paid plan card carries its own checkout link
 * (<a data-shipsite-checkout data-product="<tier id>">); the free plan has none. */
export default function PricingPage({ route, content, config }: NativeRouteProps) {
  const currentPath = route.path;
  const sections: PageSection[] = content.sections ?? [];
  const plans = sections.find((s) => s.id === "plans");
  const comparison = sections.find((s) => s.id === "comparison");
  const samples = sections.find((s) => s.id === "samples");
  const table = comparison?.table;

  return (
    <PageShell config={config} currentPath={currentPath}>
      <Section className="ss-hero pricing-hero">
        <p className="ss-eyebrow">Pricing</p>
        <h1 className="ss-h1">{content.h1}</h1>
        <p className="ss-lead">{renderCopy(content.heroText ?? "")}</p>
      </Section>

      {plans ? (
        <Section labelledBy="plans-title">
          <SectionHead title={plans.title} lead={plans.body} id="plans-title" />
          <Grid columns={3}>
            {(plans.items ?? []).map((item) => {
              const tier = TIER_BY_TITLE[item.title];
              return (
              <Point key={item.title} title={item.title}>
                <p>{renderCopy(item.body)}</p>
                <p><a className="ss-plan-buy" href={`/api/pay/checkout?plan=${encodeURIComponent(tier)}`} data-shipsite-checkout data-product={tier}>Buy {item.title}</a></p>
              </Point>
              );
            })}
          </Grid>
        </Section>
      ) : null}

      {table ? (
        <Section labelledBy="comparison-title">
          <SectionHead title={comparison?.title ?? "What separates the plans"} lead={comparison?.body} id="comparison-title" />
          <div className="ss-scroll">
            <table>
              <caption>{table.caption}</caption>
              <thead>
                <tr>
                  <th scope="col">&nbsp;</th>
                  {table.columns.map((c) => (
                    <th scope="col" key={c}>{c}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {table.rows.map((row) => (
                  <tr key={row.cells[0]}>
                    {row.cells.map((cell, i) => (
                      <th scope={i === 0 ? "row" : undefined} key={i}>{cell}</th>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      ) : null}

      <Section labelledBy="audience-gallery-title">
        <SectionHead
          title="Who checks code here"
          lead="The people the free tool is built for, checking work before it goes out."
          id="audience-gallery-title"
        />
        <Grid columns={3}>
          <MediaFigure
            src="/images/pricing/student-before-submit.jpg"
            alt="A student working at a laptop"
            caption="Checking a file before it goes in — the moment the free tool is built for."
            attribution="Yan Krukau via Pexels"
          />
          <MediaFigure
            src="/images/pricing/reviewer-pr.jpg"
            alt="A developer reviewing code at a desk"
            caption="A reviewer deciding what to say about a pull request."
            attribution="Nemuel Sereti via Pexels"
          />
          <MediaFigure
            src="/images/pricing/instructor-grading.jpg"
            alt="An instructor grading coursework at a desk"
            caption="An instructor keeping a printed record of a check."
            attribution="RDNE Stock project via Pexels"
          />
        </Grid>
      </Section>

      {samples ? (
        <Section labelledBy="samples-title">
          <SectionHead title={samples.title} lead={samples.body} id="samples-title" />
          <Grid columns={2}>
            {(samples.items ?? []).map((item) => (
              <Point key={item.title} title={item.title}>
                <p>{renderCopy(item.body)}</p>
                <pre className="ss-code-block"><code>{item.code}</code></pre>
                <p className="ss-samples-output-label">Detector output (verbatim):</p>
                <pre className="ss-code-block"><code>{item.output}</code></pre>
              </Point>
            ))}
          </Grid>
          <p className="pricing-cta-note">Both samples run on the same detector as the <a href="/" data-prose-link="">free home page tool</a> — paste them there and compare the report line by line. For a wider check across a whole repository, this <a href="/">ai code detector</a> homepage is the place to start — and the <a href="/best-ai-code-detector/">reproducible comparison page</a> shows the same test set with the live outputs side by side.</p>
        </Section>
      ) : null}

      {content.faq?.length ? (
        <Section labelledBy="faq-title">
          <SectionHead title="Billing questions" lead="The questions buyers ask before and after checkout, answered short." id="faq-title" />
          <div className="ss-faq">
            {content.faq.map((f) => (
              <details className="ss-faq-item" key={f.question}>
                <summary>{f.question}</summary>
                <p>{renderCopy(f.answer)}</p>
              </details>
            ))}
          </div>
        </Section>
      ) : null}
    </PageShell>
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
