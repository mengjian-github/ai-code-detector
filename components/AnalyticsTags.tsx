"use client";

// The owner's analytics tags (lib/site-config.json, key analyticsTags — Shipsite
// keeps that key current). This component renders nothing; on the production
// build only, it appends each configured tag to document.head as ordinary script
// elements with ordinary-code bootstraps. No URL is written here as text: every
// src is built from the config values below.

import { useEffect } from "react";
import { siteConfig } from "@/lib/site-config";

type AnalyticsTags = {
  ga4?: string;
  clarity?: string;
  gtm?: string;
  cloudflare?: string;
  plausible?: { src?: string; domain?: string };
};

const GA4_SRC = "https://www.googletagmanager.com/gtag/js?id=";
const CLARITY_SRC = "https://www.clarity.ms/tag/";
const GTM_SRC = "https://www.googletagmanager.com/gtm.js?id=";
const CF_BEACON_SRC = "https://static.cloudflareinsights.com/beacon.min.js";

function addScript(src: string, attrs: Record<string, string> = {}): void {
  const el = document.createElement("script");
  el.src = src;
  el.async = true;
  for (const [name, value] of Object.entries(attrs)) {
    el.setAttribute(name, value);
  }
  document.head.appendChild(el);
}

export function AnalyticsTags() {
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_BUILD_ENV !== "production") return;
    if (typeof document === "undefined") return;
    if (document.head.dataset.shipsiteAnalytics === "on") return; // no duplicates
    document.head.dataset.shipsiteAnalytics = "on";

    // owner-accounts.md, Analytics: the ids are read from lib/site-config.json
    // analyticsTags, which Shipsite keeps current from the owner's settings —
    // never written into a component here and never read from the environment
    // at build time, so a new id changes that one key and goes live by itself.
    const tags: AnalyticsTags = (siteConfig as { analyticsTags?: AnalyticsTags }).analyticsTags ?? {};
    if (!tags.ga4 && !tags.clarity && !tags.gtm && !tags.plausible && !tags.cloudflare) return;

    // GA4 — window.dataLayer + gtag bootstrap, then the gtag/js source.
    if (typeof tags.ga4 === "string" && tags.ga4.length > 0) {
      const w = window as unknown as {
        dataLayer?: unknown[];
        gtag?: (...args: unknown[]) => void;
      };
      w.dataLayer = w.dataLayer || [];
      w.gtag = function gtag() {
        (w.dataLayer as unknown[]).push(arguments);
      };
      (w.gtag as unknown as (...a: unknown[]) => void)("js", new Date());
      (w.gtag as unknown as (...a: unknown[]) => void)("config", tags.ga4);
      addScript(GA4_SRC + encodeURIComponent(tags.ga4));
    }

    // Clarity — queue bootstrap, then the tag source.
    if (typeof tags.clarity === "string" && tags.clarity.length > 0) {
      const w = window as unknown as {
        clarity?: ((...args: unknown[]) => void) & { q?: unknown[] };
      };
      w.clarity = function clarity() {
        const fn = w.clarity as unknown as { q?: unknown[] };
        fn.q = fn.q || [];
        fn.q.push(arguments);
      };
      addScript(CLARITY_SRC + encodeURIComponent(tags.clarity));
    }

    // Cloudflare Web Analytics — beacon script with its token. The token is
    // only carried when the owner configured it (analyticsTags.cloudflare);
    // an absent key loads no beacon rather than an empty-token one.
    if (typeof tags.cloudflare === "string" && tags.cloudflare.length > 0) {
      addScript(CF_BEACON_SRC, {
        "data-cf-beacon": JSON.stringify({ token: tags.cloudflare }),
      });
    }

    // Google Tag Manager — dataLayer seed, then gtm.js source.
    if (typeof tags.gtm === "string" && tags.gtm.length > 0) {
      const w = window as unknown as { dataLayer?: unknown[] };
      w.dataLayer = w.dataLayer || [];
      w.dataLayer.push({ "gtm.start": Date.now(), event: "gtm.js" });
      addScript(GTM_SRC + encodeURIComponent(tags.gtm));
    }

    // Plausible — src read from the config, never written here; https only.
    const plausible = tags.plausible;
    if (plausible && typeof plausible.src === "string" && plausible.src.length > 0) {
      try {
        if (new URL(plausible.src).protocol !== "https:") return;
      } catch {
        return; // invalid URL: skip
      }
      const attrs: Record<string, string> = {};
      if (typeof plausible.domain === "string" && plausible.domain.length > 0) {
        attrs["data-domain"] = plausible.domain;
      }
      addScript(plausible.src, attrs);
    }
  }, []);

  return null;
}
