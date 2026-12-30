import type { ReactNode } from "react";
import type { NativeRouteProps } from "./registry";
import { PageShell } from "./PageShell";
import { Section, SectionHead, Point } from "./page-parts";
import { resolveHref } from "@/lib/content";

type Item = { title?: string; body?: string };
type Sec = { id?: string; title?: string; body?: string; items?: Item[] };

function inline(body: string, routes: NativeRouteProps["config"]["routes"]): ReactNode {
  // The frozen copy uses markdown links [label](/path/).
  const parts = body.split(/(\[[^\]]+\]\([^)]+\))/g);
  return parts.map((part, i) => {
    const m = part.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
    if (m) {
      return <a key={i} href={resolveHref(m[2], routes)}>{m[1]}</a>;
    }
    return <span key={i}>{part}</span>;
  });
}

/** A plain content page: the document shell around the copy's own sections. */
export default function StaticShellPage({ route, content, config }: NativeRouteProps) {
  const sections = (content.sections ?? []) as Sec[];
  const faq = (content as { faq?: { question: string; answer: string }[] }).faq ?? [];
  return (
    <PageShell config={config} currentPath={route.path}>
      <section className="ss-band ss-lines" aria-label={content.h1}>
        <div className="ss-container">
          <p className="ss-eyebrow">{config.brandName}</p>
          <h1 className="ss-h1">{content.h1}</h1>
          {content.heroText ? <p className="ss-hero-lead">{inline(content.heroText, config.routes)}</p> : null}
          {(content as { lastCheckedAt?: string }).lastCheckedAt ? (
            <p className="ss-small ss-last-updated">
              <time dateTime={(content as { lastCheckedAt?: string }).lastCheckedAt}>
                Last updated {(content as { lastCheckedAt?: string }).lastCheckedAt}
              </time>
            </p>
          ) : null}
          <div className="ss-closing-action">
            <a className="btn btn--secondary" href="/">Back to the detector</a>
          </div>
        </div>
      </section>
      {sections.map((section, index) => (
        <Section key={section.id ?? index} id={section.id} labelledBy={section.id ?? `sec-${index}`}>
          <SectionHead eyebrow={String(index + 1).padStart(2, "0")} title={section.title ?? ""} id={section.id ?? `sec-${index}`} />
          {section.body ? <p className="ss-lead">{inline(section.body, config.routes)}</p> : null}
          {section.items?.length ? (
            <ol className="ss-points">
              {section.items.map((item, i) => (
                <li key={i}>
                  <Point index={String(i + 1).padStart(2, "0")} title={item.title ?? ""}>
                    {item.body ? <span>{inline(item.body, config.routes)}</span> : null}
                  </Point>
                </li>
              ))}
            </ol>
          ) : null}
          {section.id === "data" ? (
            <div className="ss-scroll" data-visual="data-map">
              <table className="data-table">
                <caption>Data at a glance — who holds it, and for how long</caption>
                <thead>
                  <tr>
                    <th scope="col">Data</th>
                    <th scope="col">Who holds it</th>
                    <th scope="col">How long</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <th scope="row">Pasted code</th>
                    <td>Your browser only</td>
                    <td>Gone when you clear the editor or close the tab</td>
                  </tr>
                  <tr>
                    <th scope="row">Account email</th>
                    <td>The sign-in provider, for your account</td>
                    <td>While the account is open; deleted on request</td>
                  </tr>
                  <tr>
                    <th scope="row">Payment details</th>
                    <td>The payment provider — never this site</td>
                    <td>Under the provider&apos;s own terms, for receipts</td>
                  </tr>
                </tbody>
              </table>
            </div>
          ) : null}
        </Section>
      ))}
      {faq.length ? (
        <Section labelledBy="page-faq">
          <SectionHead eyebrow="FAQ" title="Common questions" id="page-faq" />
          <div className="ss-faq-list">
            {faq.map((item) => (
              <details key={item.question} className="ss-faq-item">
                <summary>{item.question}</summary>
                <p>{inline(item.answer, config.routes)}</p>
              </details>
            ))}
          </div>
        </Section>
      ) : null}
    </PageShell>
  );
}
