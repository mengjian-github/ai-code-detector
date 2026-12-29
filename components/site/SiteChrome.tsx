"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { SiteConfig } from "../../lib/site-config";
import { AccountArea } from "../AccountArea";
import { SiteEvents } from "../SiteEvents";
import { ShipsiteHeaderMenu } from "../ShipsiteHeaderMenu";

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
  // The brand link above is the single home entry. Drop any nav item that would
  // repeat it (same destination) so the desktop row never shows two identical
  // links; the phone drawer keeps the full nav list unchanged.
  const seen = new Set<string>();
  const visibleNav = nav.filter((item) => {
    const isHome = item.href === "/";
    if (isHome || seen.has(item.href)) return false;
    seen.add(item.href);
    return true;
  });
  return (
    <header className="ss-header">
      <SiteEvents />
      {/* The one skip link: it appears on keyboard focus and lands on the page's
          <main id="main"> (every route renders that id). Kept out of the tab order
          only while hidden. */}
      <a className="skip-link" href="#main">Skip to content</a>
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
          {visibleNav.map((item) => (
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
          <AccountArea />
          <ShipsiteHeaderMenu className="ss-header-menu">
            <summary aria-label="Menu">Menu</summary>
            <div className="ss-header-drawer">
              <AccountArea layout="list" />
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
          </ShipsiteHeaderMenu>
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
