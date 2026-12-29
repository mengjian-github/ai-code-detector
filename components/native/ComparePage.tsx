import type { NativeRouteProps } from "./registry";
import { PageShell } from "./PageShell";
import { Section, SectionHead, Grid, Point } from "./page-parts";
import type { PageSection } from "@/lib/content";

/** Best AI Code Detector: the reproducible comparison page.
 * Same family as /pricing/: same shell, sections, grids and code blocks. */
export default function ComparePage({ route, content, config }: NativeRouteProps) {
  const currentPath = route.path;
  const sections: PageSection[] = content.sections ?? [];

  const columnsFor = (_section: PageSection): 2 => 2;

  return (
    <PageShell config={config} currentPath={currentPath}>
      <Section className="ss-hero">
        <h1 className="ss-h1">{content.h1}</h1>
        <p className="ss-lead">{renderCopy(content.heroText ?? "")}</p>
        {content.ctas?.length ? (
          <div className="ss-cta-row">
            {content.ctas.map((cta) => (
              <a
                key={cta.href}
                className={cta.primary ? "btn btn--primary" : "btn btn--secondary"}
                href={cta.href}
              >
                {cta.label}
              </a>
            ))}
          </div>
        ) : null}
      </Section>

      {sections.map((section) => (
        <Section labelledBy={`${section.id}-title`} key={section.id}>
          {/* A body split on blank lines reads as short paragraphs (blanks keep
              the copy verbatim; every fact stays). */}
          {(() => {
            const paras = String(section.body ?? "").split("\n\n");
            return (
              <>
                <SectionHead
                  title={section.title}
                  lead={renderCopy(paras[0] ?? "")}
                  id={`${section.id}-title`}
                />
                {paras.slice(1).map((para, i) => (
                  <p className="ss-lead" key={i}>{renderCopy(para)}</p>
                ))}
              </>
            );
          })()}
          <Grid columns={columnsFor(section)}>
            {(section.items ?? []).map((item, index) => (
              <Point key={item.title ?? index} title={item.title}>
                <p>{renderCopy(item.body ?? "")}</p>
                {item.code ? (
                  <pre className="ss-code-block"><code>{item.code}</code></pre>
                ) : null}
                {item.output ? (
                  <>
                    <p className="ss-samples-output-label">Detector output (verbatim):</p>
                    <pre className="ss-code-block"><code>{item.output}</code></pre>
                  </>
                ) : null}
              </Point>
            ))}
          </Grid>
          {section.table ? (
            <div className="ss-scroll">
              <table>
                <caption>{section.table.caption}</caption>
                <thead>
                  <tr>
                    <th scope="col">&nbsp;</th>
                    {section.table.columns.map((c) => (
                      <th scope="col" key={c}>{c}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {section.table.rows.map((row) => (
                    <tr key={row.cells[0]}>
                      {row.cells.map((cell, i) => (
                        <th scope={i === 0 ? "row" : undefined} key={i}>{cell}</th>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </Section>
      ))}

      {content.faq?.length ? (
        <Section labelledBy="faq-title">
          <SectionHead
            title="Questions readers ask"
            lead="Short answers to what this comparison is and is not."
            id="faq-title"
          />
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

      <Section labelledBy="related-title">
        <SectionHead title="Related pages" id="related-title" />
        <p>
          Working mainly in Python? The{" "}
          <a href="/ai-code-detector-python/" data-prose-link="">AI Code Detector for Python</a>{" "}
          is the same detector, opened on the Python preset with Python-specific pattern guidance. Just
          wondering whether a snippet was AI-written? The{" "}
          <a href="/ai-code-tester/" data-prose-link="">AI Code Tester</a>{" "}
          is the plain entry to the same detector, with the language preset left on auto.
        </p>
      </Section>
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
