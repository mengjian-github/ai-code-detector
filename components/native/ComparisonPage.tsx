// The comparison page: the copy agent's approved content/comparison.json,
// rendered with the site's own page kit (the same family as /pricing/: hero,
// sections, cards, table, FAQ, closing). No tool, account or price is added —
// this is content. Every string comes from the content file; only structure
// and links to the site's own routes are ours.
import type { PageContent, PageSection } from "@/lib/content";
import type { Route, SiteConfig } from "@/lib/site-config";
import { Cards, Closing, Faq, HeroTool, Section } from "../Layout";
import { PageShell } from "./PageShell";

type Props = {
  route: Route;
  content: PageContent;
  config: SiteConfig;
};

export default function ComparisonPage({ route, content, config }: Props) {
  const sections = content.sections ?? [];
  const find = (id: string): PageSection | undefined => sections.find((section) => section.id === id);
  const provable = find("what-detectors-prove");
  const table = find("table");
  const rivals = find("where-rivals-win");
  const samples = find("samples");
  const worked = find("worked-example");
  const tryIt = find("try-it");
  const faq = content.faq ?? [];

  return (
    <PageShell config={config} currentPath={route.path}>
      {/* The first screen: the H1, the short answer and the tool's own verb —
          nothing decorative competes with them. */}
      <HeroTool id="detector" title={content.h1} intro={content.heroText} lead={null}>
        <div className="ss-closing-action">
          <a className="ss-button ss-button--primary" href="#try-it" data-cta="detector">
            Run the detector
          </a>
        </div>
      </HeroTool>

      {/* The standard the comparison is judged against, then the three items. */}
      {provable ? (
        <Section id={provable.id} title={provable.title}>
          <p>{provable.body}</p>
          {provable.items && provable.items.length ? (
            <Cards>
              {provable.items.map((item) => (
                <article className="ss-card" key={item.title}>
                  <h3>{item.title}</h3>
                  <p>{item.body}</p>
                </article>
              ))}
            </Cards>
          ) : null}
        </Section>
      ) : null}

      {/* The evidence table: its own scroll frame, caption, column heads. */}
      {table ? (
        <Section id={table.id} title={table.title}>
          <p>{table.body}</p>
          <div className="ss-scroll">
            <table className="ss-table">
              <caption>{table.title}</caption>
              <thead>
                <tr>
                  <th scope="col">Deciding factor</th>
                  <th scope="col">Browser-local check (this site)</th>
                  <th scope="col">Cloud detectors</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th scope="row">Verifiable evidence</th>
                  <td>
                    Every flag carries a line number, the pattern found there and a counterexample you can read and
                    disagree with. Reports download as plain text.
                  </td>
                  <td>
                    A score or a verdict band, usually without the lines behind it. Where a vendor publishes its
                    evidence, it is their claim, not our measurement.
                  </td>
                </tr>
                <tr>
                  <th scope="row">Languages</th>
                  <td>
                    Python, JavaScript/TypeScript and Java — the three this site&apos;s analysis genuinely covers, with
                    language-shaped checks for each.
                  </td>
                  <td>
                    C++, Go, Ruby, MATLAB and others on paid plans: broader coverage, stated by the vendor and not
                    reproduced by us.
                  </td>
                </tr>
                <tr>
                  <th scope="row">What happens to your code</th>
                  <td>
                    Nothing leaves the tab: analysis runs in the browser, works with the network disconnected after
                    load, and needs no account.
                  </td>
                  <td>
                    The snippet is uploaded and processed on the vendor&apos;s server, under their retention policy —
                    worth reading before you paste.
                  </td>
                </tr>
                <tr>
                  <th scope="row">Practical limits</th>
                  <td>
                    One snippet at a time, no repository-wide audits and no management dashboards, by design.
                  </td>
                  <td>
                    Bulk and batch scoring across a repository or an organization, plus dashboards across contributors.
                  </td>
                </tr>
                <tr>
                  <th scope="row">Accuracy claims</th>
                  <td>Not published as a percentage: the research behind this page puts binary detection near coin-flip level.</td>
                  <td>Vendor-stated figures on their own pages; not verified by us.</td>
                </tr>
              </tbody>
            </table>
          </div>
        </Section>
      ) : null}

      {/* Equal-width cards: the three things cloud detectors genuinely do better. */}
      {rivals ? (
        <Section id={rivals.id} title={rivals.title}>
          <p>{rivals.body}</p>
          {rivals.items && rivals.items.length ? (
            <Cards>
              {rivals.items.map((item) => (
                <article className="ss-card" key={item.title}>
                  <h3>{item.title}</h3>
                  <p>{item.body}</p>
                </article>
              ))}
            </Cards>
          ) : null}
        </Section>
      ) : null}

      {/* The two reproducible samples, as a list the eye can scan. */}
      {samples ? (
        <Section id={samples.id} title={samples.title}>
          <p>{samples.body}</p>
          {samples.items && samples.items.length ? (
            <div className="ss-set">
              <ul className="ss-points" data-columns={String(samples.items.length)}>
                {samples.items.map((item) => (
                  <li key={item.title}>
                    <div className="ss-point">
                      <strong className="ss-point-title">{item.title}</strong>
                      <span>{item.body}</span>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </Section>
      ) : null}

      {/* The worked example: paste → checked output → what you do with it. */}
      {worked ? (
        <Section id={worked.id} title={worked.title}>
          <p>{worked.body}</p>
          {worked.items && worked.items.length ? (
            <Cards>
              {worked.items.map((item) => (
                <article className="ss-card" key={item.title}>
                  <h3>{item.title}</h3>
                  <p>{item.body}</p>
                </article>
              ))}
            </Cards>
          ) : null}
        </Section>
      ) : null}

      {/* The tool itself, preloaded nowhere: the visitor's own input, on their device. */}
      {tryIt ? (
        <Section id={tryIt.id} title={tryIt.title}>
          <p>{tryIt.body}</p>
          <div className="ss-closing-action">
            <a className="ss-button ss-button--primary" href="/#detector">
              Open the detector
            </a>
            <a className="ss-button" href="/">
              Read the method
            </a>
          </div>
        </Section>
      ) : null}

      {faq.length ? (
        <Section id="faq" title="Questions this page answers">
          <Faq items={faq.map((item) => ({ question: item.question, answer: item.answer }))} />
        </Section>
      ) : null}

      {/* One closing action, back to this page's own tool. */}
      <Closing
        id="try-now"
        title="Run the comparison on your own code"
        line="Load a sample, edit it, analyze — the evidence comes back line by line, on your device."
        action={
          <a className="ss-button ss-button--primary" href="#detector" data-cta="detector">
            Run the detector
          </a>
        }
      />
    </PageShell>
  );
}
