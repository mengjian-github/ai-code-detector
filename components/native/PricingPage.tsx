import type { NativeRouteProps } from "./registry";
import { PageShell } from "./PageShell";
import { Section, SectionHead, Grid, Point } from "./page-parts";
import { inlineText, resolveHref } from "@/lib/content";
import type { PageContentSection } from "@/lib/content";

/** Pricing: the plan cards, the comparison table and the billing FAQ.
 * Free-first launch: no buy button — each plan shows "Coming soon". */
export default function PricingPage({ route, content, config }: NativeRouteProps) {
  const currentPath = route.path;
  const sections: PageContentSection[] = content.sections ?? [];
  const plans = sections.find((s) => s.id === "plans");
  const comparison = sections.find((s) => s.id === "comparison");
  const table = comparison?.table;

  return (
    <PageShell config={config} currentPath={currentPath}>
      <Section className="ss-hero">
        <p className="ss-eyebrow">Pricing</p>
        <h1>{content.h1}</h1>
        <p className="ss-lead">{inlineText(content.heroText ?? "", resolveHref("/", config.routes))}</p>
      </Section>

      {plans ? (
        <Section labelledBy="plans-title">
          <SectionHead title={plans.title} lead={plans.body} id="plans-title" />
          <Grid columns={3}>
            {plans.items.map((item) => (
              <Point key={item.title} title={item.title}>
                <p>{renderCopy(item.body)}</p>
                <p className="ss-plan-soon">Coming soon — this site launches free first. Nothing to buy today.</p>
              </Point>
            ))}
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

      {content.faq?.length ? (
        <Section labelledBy="faq-title">
          <SectionHead title="Billing questions" lead="The questions buyers ask before and after checkout, answered short." id="faq-title" />
          <div className="ss-faq">
            {content.faq.map((f) => (
              <details className="ss-faq-item" key={f.question}>
                <summary>{f.question}</summary>
                <p>{f.answer}</p>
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
