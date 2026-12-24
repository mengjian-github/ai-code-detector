// Home renders on the server (see pages/HomePage.tsx) so its crawler-facing
// links ship in the static HTML; every other page renders in its client file.
import HomePage from "../pages/HomePage";
import PrivacyPage from "./PrivacyPage";
import TermsPage from "./TermsPage";
import ContactPage from "./ContactPage";
import PricingPage from "./PricingPage";
import CookiesPage from "./CookiesPage";
import RefundPage from "./RefundPage";
import type { ComponentType } from "react";
import type { Route, SiteConfig } from "../../lib/site-config";
import type { PageContent } from "../../lib/content";

// The native authoring agent's route mount point. PageRenderer statically
// imports this registry and, while rendering a route, looks up nativeRoutes by
// the route's engine-normalized path (trailing slash: "/", "/pricing/"). On a
// hit it renders the registered component as the whole page body inside the
// document shell. Every page of the site is registered here as its own file.

export type NativeRouteProps = {
  route: Route;
  content: PageContent;
  config: SiteConfig;
};

export const nativeRoutes: Record<string, ComponentType<NativeRouteProps>> = {
  "/": HomePage,
  "/privacy/": PrivacyPage,
  "/contact/": ContactPage,
  "/terms/": TermsPage,
  "/pricing/": PricingPage,
  "/cookies/": CookiesPage,
  "/refund/": RefundPage,
};
