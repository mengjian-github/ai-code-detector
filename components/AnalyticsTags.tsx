// Owner analytics tags. "use client" so the effect can touch document.head;
// the component renders nothing (return null) and appends the configured tags
// only on the production build (NEXT_PUBLIC_BUILD_ENV=production, the contract
// for production). Every URL comes from lib/site-config.json's analyticsTags —
// this file names no address of its own; a tag without a configured id is
// skipped, so a config change only ever adds or removes its own vendor.
// The bootstrap is ordinary code in the effect, never script text: GA4's
// dataLayer/gtag queue, Clarity's queue, GTM's dataLayer push. Plausible's src
// is read from the config and checked for https: before it is used.
"use client";

import { useEffect } from "react";
import { isPreviewDeployment } from "@/lib/site-config";
import siteConfigJson from "@/lib/site-config.json";

type AnalyticsTags = {
  ga4?: string | null;
  clarity?: string | null;
  gtm?: string | null;
  cloudflare?: string | null;
  plausible?: { src?: string | null; domain?: string | null } | null;
};

type CloudflareBeacon = { token: string; spa: boolean };

const tags = (siteConfigJson as { analyticsTags?: AnalyticsTags }).analyticsTags ?? {};

function addScript(src: string, configure?: (script: HTMLScriptElement) => void): void {
  if (document.head.querySelector(`script[src="${src}"]`)) return; // never a duplicate
  const script = document.createElement("script");
  script.src = src;
  script.async = true;
  configure?.(script);
  document.head.appendChild(script);
}

export default function AnalyticsTags() {
  useEffect(() => {
    // Production only: preview and dev builds never load a vendor's tag.
    if (isPreviewDeployment()) return;

    const { ga4, clarity, gtm, cloudflare, plausible } = tags;

    if (typeof ga4 === "string" && ga4) {
      // GA4: the queue first, then the library.
      const w = window as unknown as {
        dataLayer?: unknown[];
        gtag?: (...args: unknown[]) => void;
      };
      w.dataLayer = w.dataLayer || [];
      w.gtag = function gtag() {
        // eslint-disable-next-line prefer-rest-params
        (w.dataLayer as unknown[]).push(arguments);
      };
      w.gtag("js", new Date());
      w.gtag("config", ga4);
      addScript(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(ga4)}`);
    }

    if (typeof clarity === "string" && clarity) {
      const w = window as unknown as {
        clarity?: { q?: unknown[] } & ((...args: unknown[]) => void);
      };
      w.clarity =
        w.clarity ||
        function clarityQueue() {
          // eslint-disable-next-line prefer-rest-params
          ((w.clarity as { q?: unknown[] }).q = (w.clarity as { q?: unknown[] }).q || []).push(
            arguments,
          );
        };
      addScript(`https://www.clarity.ms/tag/${encodeURIComponent(clarity)}`);
    }

    if (typeof gtm === "string" && gtm) {
      const w = window as unknown as { dataLayer?: unknown[] };
      w.dataLayer = w.dataLayer || [];
      w.dataLayer.push({ "gtm.start": Date.now(), event: "gtm.js" });
      addScript(`https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(gtm)}`);
    }

    if (typeof cloudflare === "string" && cloudflare) {
      const beacon: CloudflareBeacon = { token: cloudflare, spa: true };
      addScript("https://static.cloudflareinsights.com/beacon.min.js", (script) => {
        script.setAttribute("data-cf-beacon", JSON.stringify(beacon));
      });
    }

    const plausibleSrc =
      plausible && typeof plausible.src === "string" && plausible.src ? plausible.src : "";
    if (plausibleSrc) {
      try {
        if (new URL(plausibleSrc).protocol === "https:") {
          const domain =
            plausible && typeof plausible.domain === "string" && plausible.domain
              ? plausible.domain
              : "";
          addScript(plausibleSrc, (script) => {
            if (domain) script.setAttribute("data-domain", domain);
          });
        }
      } catch {
        // An invalid src is skipped; a tag that cannot be built is not loaded.
      }
    }
  }, []);

  return null;
}
