"use client";

import type { NativeRouteProps } from "./registry";
import CodeDetectorTool from "./CodeDetectorTool";
import { MediaFigure } from "./page-parts";

/**
 * The site's home page: the tool first, on the vermilion band, then the
 * explanations the frozen copy approved, in the order the copy lists them.
 */
export default function HomePage({ route, content, config }: NativeRouteProps) {
  return (
    <>
      <section className="ss-band" id="tool-band" aria-label="Code pattern detector">
        <div className="ss-container ss-hero-tool">
          <div className="ss-hero-head">
            <p className="ss-eyebrow">{config.brandName}</p>
            <h1 className="ss-h1">{content.h1}</h1>
          </div>
          <CodeDetectorTool locale={config.language} />
          <p className="ss-hero-lead">{renderCopy(content.heroText)}</p>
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
            <MediaFigure
              src="/images/slots/home-hero.png"
              alt="Editorial drawing of a line-numbered code page; a slim vermilion bar marks three of the rows in the gutter"
              caption="What a flag looks like: a slim red bar beside the line number, one per flagged row."
              attribution="Digital Buggu via Pexels"
              className="media-figure media-figure--wide"
            />
            {content.sections.filter((section) => section.id !== "how-to-detect").map((section) => (
              <div key={section.id} className="ss-flow">
                <h3>{section.title}</h3>
                {section.body ? <p>{renderCopy(section.body)}</p> : null}
                {section.items?.map((item, i) => (
                  <p key={i}><strong>{item.title}</strong>{item.body ? ` — ${item.body}` : ""}</p>
                ))}
                {section.id === "limits" ? (
                  <div className="ss-media-row">
                    <MediaFigure
                      src="/images/official/og-2.jpg"
                      alt="FastReload/AICodeDetector: Detect whether code was AI-written — official share image"
                      caption="The share image published on the FastReload/AICodeDetector GitHub repository page."
                      attribution="github.com"
                      className="media-figure media-figure--small"
                    />
                    <MediaFigure
                      src="/images/official/og-4.png"
                      alt="AI Code Detection - Sectora Docs — official share image"
                      caption="The share image published on Sectora's documentation page for AI code detection."
                      attribution="sectora.io"
                      className="media-figure media-figure--small"
                    />
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      </section>

      {(() => {
        const detect = content.sections.find((section) => section.id === "how-to-detect");
        if (!detect) return null;
        return (
          <section className="ss-section ss-lines" id="how-to-detect">
            <div className="ss-container">
              <div className="ss-head">
                <h2>{detect.title}</h2>
                {detect.body ? <p className="ss-lead">{renderCopy(detect.body)}</p> : null}
              </div>
              {detect.items && detect.items.length > 0 ? (
                <ul className="ss-checklist">
                  {detect.items.map((item) => (
                    <li key={item.title}>
                      <strong>{item.title}</strong>
                      {item.body ? <span>{renderCopy(item.body)}</span> : null}
                    </li>
                  ))}
                </ul>
              ) : null}
              {detect.snippets && detect.snippets.length > 0
                ? detect.snippets.map((pair) => (
                    <div key={pair.language} className="ss-snippet-pair">
                      <p className="ss-snippet-lang">{pair.language}</p>
                      <div className="ss-snippet-row">
                        <figure className="ss-snippet">
                          <figcaption>
                            <span className="ss-snippet-tag ss-snippet-tag--ai">AI-typical</span>
                          </figcaption>
                          <pre><code>{pair.ai}</code></pre>
                        </figure>
                        <figure className="ss-snippet">
                          <figcaption>
                            <span className="ss-snippet-tag">Human-typical</span>
                          </figcaption>
                          <pre><code>{pair.human}</code></pre>
                        </figure>
                      </div>
                      {pair.caption ? <p className="ss-snippet-caption">{pair.caption}</p> : null}
                    </div>
                  ))
                : null}
              {detect.limitsNote ? <p className="ss-limits-note">{renderCopy(detect.limitsNote)}</p> : null}
            </div>
          </section>
        );
      })()}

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
            <a className="btn btn--primary" href="#detector">Analyze this code</a>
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
