import HomeSections from "../native/HomePage";
import type { Route, SiteConfig } from "../../lib/site-config";
import type { PageContent } from "../../lib/content";

type Props = { route: Route; content: PageContent; config: SiteConfig };

/**
 * Home rendered on the server so its markup ships in the static export: the
 * closing section below (with its link to /pricing/#pricing) is real HTML a
 * crawler reads, not markup the client router draws after hydration. The
 * sections themselves stay in the frozen-copy component; nothing about the
 * tool, its flow or its copy changes here.
 */
export default function HomePage(props: Props) {
  return (
    <>
      <HomeSections {...props} />
      <section className="ss-section ss-lines ss-closing">
        <div className="ss-container">
          <p className="ss-small ss-pricing-link">
            <a href="/pricing/#pricing" data-prose-link="">See plans and pricing</a>
          </p>
        </div>
      </section>
    </>
  );
}
