import type { ReactNode } from "react";
import type { Route, SiteConfig } from "@/lib/site-config";
import type { PageContent } from "@/lib/content";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";

/**
 * The document chrome every native page sits in: skip link, header, main, footer.
 * It renders no layout of its own — the page body owns its sections.
 */
export function PageShell({
  config,
  currentPath,
  children,
}: {
  config: SiteConfig;
  currentPath: string;
  children: ReactNode;
}) {
  return (
    <>
      <SiteHeader config={config} currentPath={currentPath} />
      <main id="main" tabIndex={-1}>{children}</main>
      <SiteFooter config={config} currentPath={currentPath} />
    </>
  );
}
