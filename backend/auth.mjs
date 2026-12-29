// Google sign-in for AI Code Detector: this site's own OAuth client, its own state and nonce, and only the
// "openid email profile" scope. It is never a shared ShipSite account; the site keeps its own identity on
// sign-in and on logout.

import { json, redirect, readBody, jsonError } from "./security.mjs";
import { createSession, getSession, deleteSession } from "./session.mjs";
import { createSessionCookie } from "./session.mjs";

export async function handleAuth(request, env, ctx) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;

  if (path === "/api/auth/config" && method === "GET") {
    return json({ sign_in_ready: hasGoogle(env) });
  }

  if (path === "/api/auth/google/start" && method === "GET") {
    if (!hasGoogle(env)) {
      if (env.SHIPSITE_ENVIRONMENT === "preview") {
        return redirect("/?sign_in=google_auth_not_configured");
      }
      return json({ error: "google_auth_not_configured" }, 409);
    }
    const redirectUri = `${url.origin}/api/auth/google/callback`;
    const state = crypto.randomUUID();
    const nonce = crypto.randomUUID();
    // Where to send the visitor after sign-in: only same-site paths ("/…",
    // never "//…" which a browser reads as another origin). Default "/".
    const returnToRaw = url.searchParams.get("returnTo") || "";
    const returnTo = returnToRaw.startsWith("/") && !returnToRaw.startsWith("//") ? returnToRaw : "/";
    // One host-only, one-shot cookie carries both values this site issued,
    // plus the encoded post-sign-in destination.
    const cookie = setStateCookie(env, `${state}.${nonce}.${encodeURIComponent(returnTo)}`);
    const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("client_id", env.GOOGLE_CLIENT_ID);
    authUrl.searchParams.set("redirect_uri", redirectUri);
    authUrl.searchParams.set("scope", "openid email profile");
    authUrl.searchParams.set("access_type", "online");
    authUrl.searchParams.set("prompt", "select_account");
    authUrl.searchParams.set("state", state);
    authUrl.searchParams.set("nonce", nonce);
    const response = redirect(authUrl.toString());
    response.headers.append("Set-Cookie", cookie);
    return response;
  }

  if (path === "/api/auth/google/callback" && method === "GET") {
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state");
    const cookiePair = getCookie(request.headers.get("Cookie"), "state") || "";
    // The cookie is "<state>.<nonce>.<encoded returnTo>"; the destination is
    // optional for cookies issued before the returnTo round-trip existed.
    const cookieParts = cookiePair.split(".");
    const [cookieState, cookieNonce] = cookieParts;
    const cookieReturnTo = (() => {
      try {
        const value = decodeURIComponent(cookieParts.slice(2).join(".") || "");
        return value.startsWith("/") && !value.startsWith("//") ? value : "/";
      } catch { return "/"; }
    })();
    if (!code || !state || !cookieState || !cookieNonce || state !== cookieState) {
      return redirect(withParam(cookieReturnTo, "sign_in", "invalid_state"));
    }
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: env.GOOGLE_CLIENT_ID,
        client_secret: env.GOOGLE_CLIENT_SECRET,
        redirect_uri: `${url.origin}/api/auth/google/callback`,
        grant_type: "authorization_code",
      }),
    });
    const token = await tokenRes.json();
    if (!token.access_token) return redirect(withParam(cookieReturnTo, "sign_in", "google_auth_failed"));
    // The id_token must echo the nonce this site sent with the authorization request.
    const claims = token.id_token ? readJwtClaims(token.id_token) : null;
    if (!claims || claims.nonce !== cookieNonce) {
      return redirect(withParam(cookieReturnTo, "sign_in", "invalid_state"));
    }
    const profileRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { authorization: `Bearer ${token.access_token}` },
    });
    const profile = await profileRes.json();
    if (!profile.sub) return redirect(withParam(cookieReturnTo, "sign_in", "google_auth_failed"));
    const session = await createSession(env.DB, profile.sub, profile.email || "");
    // Clear the one-shot state cookie so it cannot be replayed.
    const response = redirect(cookieReturnTo);
    response.headers.append("Set-Cookie", createSessionCookie(session.id, url));
    response.headers.append("Set-Cookie", clearStateCookie());
    return response;
  }

  if (path === "/api/auth/me" && method === "GET") {
    const session = await getSession(env.DB, request.headers.get("Cookie"));
    if (!session) return json({ error: "unauthenticated" }, 401);
    return json({ user: { email: session.email, sub: session.sub } });
  }

  if (path === "/api/auth/logout" && method === "POST") {
    await deleteSession(env.DB, request.headers.get("Cookie"));
    const response = json({ ok: true });
    response.headers.append(
      "Set-Cookie",
      "sid=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; Secure; SameSite=Lax",
    );
    return response;
  }

  return null;
}

function hasGoogle(env) {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
}

function withParam(path, key, value) {
  return path + (path.includes("?") ? "&" : "?") + key + "=" + encodeURIComponent(value);
}

function getCookie(header, name) {
  if (!header) return null;
  const match = header.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return match ? match[1] : null;
}

/** The payload of a JWT such as Google's id_token, decoded without checking its signature:
 *  it came straight from Google's token endpoint over TLS, exchanged with this site's own
 *  client secret for the code this site issued. */
function readJwtClaims(token) {
  const segment = String(token).split(".")[1];
  if (!segment) return null;
  const base64 = segment.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  try {
    const bytes = Uint8Array.from(atob(padded), (ch) => ch.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
}

function clearStateCookie() {
  return "state=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; Secure; SameSite=Lax";
}

function setStateCookie(env, state) {
  // The state cookie is host-only on every environment: it never needs a
  // domain, so preview and production each keep their own state isolated.
  void env;
  return `state=${state}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=3600`;
}