import HomePage from "./HomePage";
import PrivacyPage from "./PrivacyPage";
import TermsPage from "./TermsPage";
import ContactPage from "./ContactPage";
import PricingPage from "./PricingPage";
import ComparePage from "./ComparePage";
import CookiesPage from "./CookiesPage";
import RefundPage from "./RefundPage";
import PythonDetectorPage from "./PythonDetectorPage";
import JavaDetectorPage from "./JavaDetectorPage";
import AiCodeTesterPage from "./AiCodeTesterPage";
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
  "/best-ai-code-detector/": ComparePage,
  "/ai-code-detector-python/": PythonDetectorPage,
  "/ai-code-detector-java/": JavaDetectorPage,
  "/ai-code-tester/": AiCodeTesterPage,
  "/cookies/": CookiesPage,
  "/refund/": RefundPage,
};
