// Cookie helpers for AI Code Detector's auth flow.
// The site sets its own cookies; it never shares them with ShipSite or another site.

export function setSessionCookie(env, state) {
  const isPreview = env.SHIPSITE_ENVIRONMENT === "preview";
  return `state=${state}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=3600${isPreview ? "; Domain=.shipsite-preview.dev" : ""}`;
}

export function clearSessionCookie() {
  return "state=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax";
}
