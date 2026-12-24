"use client";

import type { NativeRouteProps } from "./registry";
import CodeDetectorTool from "./CodeDetectorTool";

/**
 * The site's home page sections: the tool first, on the vermilion band, then
 * the explanations the frozen copy approved, in the order the copy lists
 * them. It renders as the body of the server page in pages/HomePage.tsx,
 * which appends the closing section carrying the static link to
 * /pricing/#pricing so crawlers discover the pricing page from the home
 * HTML itself.
 */
export default function HomeSections({ route, content, config }: NativeRouteProps) {
  return (
    <>
      <section className="ss-band" id="tool-band" aria-label="Code pattern detector">
        <div className="ss-container ss-hero-tool">
          <div className="ss-hero-head">
            <p className="ss-eyebrow">{config.brandName}</p>
            <h1 className="ss-h1">{content.h1}</h1>
            <p className="ss-hero-lead">{renderCopy(content.heroText)}</p>
          </div>
          <CodeDetectorTool locale={config.language} />
        </div>
      </section>

      <section className="ss-section ss-lines">
        <div className="ss-container">
          <div className="ss-head">
            <h2>How it works</h2>
            <p className="ss-lead">
              Paste or drop source, press Analyze, and read the verdict painted on your own lines.
            </p>
          </div>
          <div className="ss-flow">
            <ol className="ss-points">
              <li><div className="ss-point"><strong className="ss-point-title">Give the code</strong><span>Paste it, drop a file, or choose one from disk. Nothing is uploaded.</span></div></li>
              <li><div className="ss-point"><strong className="ss-point-title">Watch the stages</strong><span>Stripping comments, scoring signals, weighing the evidence — each stage reports as it runs.</span></div></li>
              <li><div className="ss-point"><strong className="ss-point-title">Read the verdict</strong><span>A clear label, the lines it anchored to, and a counterexample for each signal.</span></div></li>
              <li><div className="ss-point"><strong className="ss-point-title">Keep the report</strong><span>Copy it or download it as a file, then start again with new code.</span></div></li>
            </ol>
            {content.sections.map((section) => (
              <div key={section.id} className="ss-flow">
                <h3>{section.title}</h3>
                {section.body ? <p>{renderCopy(section.body)}</p> : null}
                {section.items?.map((item, i) => (
                  <p key={i}><strong>{item.title}</strong>{item.body ? ` — ${item.body}` : ""}</p>
                ))}
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="ss-section ss-lines">
        <div className="ss-container">
          <div className="ss-head">
            <h2>What it looks for</h2>
            <p className="ss-lead">
              Three signals carry the verdict: narrating comments, repeated twin functions, and naming habits.
            </p>
          </div>
          <div className="ss-scroll">
            <table className="data-table">
              <caption className="ss-small">Signals the detector weighs</caption>
              <thead>
                <tr><th scope="col">Signal</th><th scope="col">What it means</th><th scope="col">Weight</th></tr>
              </thead>
              <tbody>
                <tr><th scope="row">Narrating comment</th><td>A comment that restates the line below it</td><td>High</td></tr>
                <tr><th scope="row">Repeated twin</th><td>Two functions with the same body under different names</td><td>High</td></tr>
                <tr><th scope="row">Naming habit</th><td>Over-uniform names, temp variables, placeholder suffixes</td><td>Medium</td></tr>
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <section className="ss-section ss-lines ss-band">
        <div className="ss-container">
          <div className="ss-head">
            <h2>Try it now</h2>
            <p className="ss-lead">Load the sample, or paste your own file. The tool runs in your browser.</p>
          </div>
          <div className="ss-closing-action">
            <a className="btn btn--primary" href="#tool">Analyze code</a>
          </div>
        </div>
      </section>
    </>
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
