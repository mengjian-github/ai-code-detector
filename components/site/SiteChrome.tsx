"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { SiteConfig } from "../../lib/site-config";
import { SiteEvents } from "../SiteEvents";

type ChromeProps = {
  config: SiteConfig;
  /** Optional override; without it the current path comes from usePathname. */
  currentPath?: string;
  /** @deprecated kept so older pages that pass `path` still type-check. */
  path?: string;
};

function isActive(href: string, currentPath: string): boolean {
  const normalized = currentPath.endsWith("/") ? currentPath : currentPath + "/";
  const target = href.endsWith("/") ? href : href + "/";
  return normalized === target || (target !== "/" && normalized.startsWith(target));
}

/** The document header: brand logo, the page links, the one primary action. */
export function SiteHeader({ config, currentPath, path }: ChromeProps) {
  const pathname = usePathname();
  const activePath = currentPath ?? path ?? pathname ?? "/";
  const brandLogo = config.brandLogo;
  const nav = config.nav ?? [];
  return (
    <header className="ss-header">
      <SiteEvents />
      <a className="ss-skip" href="#main">Skip to content</a>
      <div className="ss-header-row">
        <Link className="ss-brand" href="/" aria-label="AI Code Detector home">
          {brandLogo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <span className="ss-brand-mark"><img src={brandLogo} alt="" /></span>
          ) : (
            <span className="ss-brand-mark" aria-hidden="true">AD</span>
          )}
          <span className="ss-brand-name">AI Code Detector</span>
        </Link>
        <nav className="ss-header-nav" aria-label="Main">
          {nav.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              aria-current={isActive(item.href, activePath) ? "page" : undefined}
            >
              {item.label}
            </Link>
          ))}
        </nav>
        <div className="ss-header-actions">
          <details className="ss-header-menu">
            <summary aria-label="Menu">Menu</summary>
            <div className="ss-header-drawer">
              {nav.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={isActive(item.href, activePath) ? "page" : undefined}
                >
                  {item.label}
                </Link>
              ))}
            </div>
          </details>
        </div>
      </div>
    </header>
  );
}

/** The document footer: the owner's link groups, the note, the small print. */
export function SiteFooter({ config }: ChromeProps) {
  const groups = config.footerGroups ?? [];
  const note = (config as { footerNote?: string }).footerNote;
  return (
    <footer className="ss-footer">
      <div className="ss-container">
        <div className="ss-footer-columns">
          {groups.map((group) => (
            <div key={group.title}>
              <h2>{group.title}</h2>
              <ul>
                {group.links.map((link) => (
                  <li key={link.href}>
                    <Link href={link.href}>{link.label}</Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        {note ? <p>{note}</p> : null}
        <p className="ss-footer-small">
          © {new Date().getFullYear()} AI Code Detector. Analysis runs in your browser — nothing is
          uploaded.
        </p>
      </div>
    </footer>
  );
}
