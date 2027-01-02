import type { ReactNode } from "react";
import type { NativeRouteProps } from "./registry";
import { PageShell } from "./PageShell";
import { Section, SectionHead, Point } from "./page-parts";
import { resolveHref } from "@/lib/content";
import CodeDetectorTool from "./CodeDetectorTool";

type Item = { title?: string; body?: string };
type Sec = { id?: string; title?: string; body?: string; items?: Item[] };

function inline(body: string, routes: NativeRouteProps["config"]["routes"]): ReactNode {
  // The frozen copy uses markdown links [label](/path/), **bold** and *italic*.
  const parts = body.split(/(\[[^\]]+\]\([^)]+\)|__[^_]+__|\*\*[^*]+\*\*|\*[^*]+\*)/g);
  return parts.map((part, i) => {
    const link = part.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
    if (link) {
      return <a key={i} href={resolveHref(link[2], routes)}>{link[1]}</a>;
    }
    const dunderBold = part.match(/^__([^_]+)__$/);
    if (dunderBold) {
      // A markdown-emphasis-looking span around a code identifier:
      // render it as bold markup, not as raw markdown text.
      return <strong key={i}>{part}</strong>;
    }
    const bold = part.match(/^\*\*([^*]+)\*\*$/);
    if (bold) {
      return <strong key={i}>{bold[1]}</strong>;
    }
    const italic = part.match(/^\*([^*]+)\*$/);
    if (italic) {
      return <em key={i}>{italic[1]}</em>;
    }
    return <span key={i}>{part}</span>;
  });
}

/** The Java-preset entry to the site's one detector: the same tool, this page's copy. */
export default function JavaDetectorPage({ route, content, config }: NativeRouteProps) {
  const sections = (content.sections ?? []) as Sec[];
  const faq = (content as { faq?: { question: string; answer: string }[] }).faq ?? [];
  return (
    <PageShell config={config} currentPath={route.path}>
      <section className="ss-band ss-lines" aria-label={content.h1}>
        <div className="ss-container">
          <p className="ss-eyebrow">{config.brandName}</p>
          <h1 className="ss-h1">{content.h1}</h1>
          {content.heroText ? <p className="ss-hero-lead">{inline(content.heroText, config.routes)}</p> : null}
        </div>
      </section>
      <Section labelledBy="page-tool">
        <div className="ss-container">
          <CodeDetectorTool locale="en" presetLanguage="java" />
        </div>
      </Section>
      {sections.map((section, index) => (
        <Section key={section.id ?? index} id={section.id} labelledBy={section.id ?? `sec-${index}`}>
          <SectionHead eyebrow={String(index + 1).padStart(2, "0")} title={section.title ?? ""} id={section.id ?? `sec-${index}`} />
          {section.body ? <p className="ss-lead">{inline(section.body, config.routes)}</p> : null}
          {section.items?.length ? (
            <ol className="ss-points" data-numbered>
              {section.items.map((item, i) => (
                <li key={i}>
                  <Point index={String(i + 1).padStart(2, "0")} title={item.title ?? ""}>
                    {item.body ? <span>{inline(item.body, config.routes)}</span> : null}
                  </Point>
                </li>
              ))}
            </ol>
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
      <Section labelledBy="related-title">
        <SectionHead title="Related pages" id="related-title" />
        <p>
          The same review for Python source lives on the{" "}
          <a href="/ai-code-detector-python/" data-prose-link="">Python detector page</a>, and the{" "}
          <a href="/ai-code-tester/" data-prose-link="">AI Code Tester</a>{" "}
          is the same detector with the language left on auto for mixed snippets.
        </p>
      </Section>
    </PageShell>
  );
}
