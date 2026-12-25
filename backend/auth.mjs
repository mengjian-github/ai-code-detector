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
    // One host-only, one-shot cookie carries both values this site issued.
    const cookie = setStateCookie(env, `${state}.${nonce}`);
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
    const [cookieState, cookieNonce] = cookiePair.split(".");
    if (!code || !state || !cookieState || !cookieNonce || state !== cookieState) {
      return redirect("/?sign_in=invalid_state");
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
    if (!token.access_token) return redirect("/?sign_in=google_auth_failed");
    // The id_token must echo the nonce this site sent with the authorization request.
    const claims = token.id_token ? readJwtClaims(token.id_token) : null;
    if (!claims || claims.nonce !== cookieNonce) {
      return redirect("/?sign_in=invalid_state");
    }
    const profileRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { authorization: `Bearer ${token.access_token}` },
    });
    const profile = await profileRes.json();
    if (!profile.sub) return redirect("/?sign_in=google_auth_failed");
    const session = await createSession(env.DB, profile.sub, profile.email || "");
    // Clear the one-shot state cookie so it cannot be replayed.
    const response = redirect("/");
    response.headers.append("Set-Cookie", createSessionCookie(session.id, url));
    response.headers.append("Set-Cookie", clearStateCookie());
    return response;
  }

  if (path === "/api/auth/me" && method === "GET") {
    // The platform broker writes shipsite_sessions (token_hash = SHA-256 hex of the
    // shipsite_session cookie token); this site's own Google callback writes the legacy
    // `sessions` table under `sid`. Both stay valid, shipsite_sessions first.
    const cookieHeader = request.headers.get("Cookie");
    const token = getCookie(cookieHeader, "shipsite_session") || "";
    if (token) {
      const row = await env.DB
        .prepare("SELECT id, user_sub, user_email, expires_at FROM shipsite_sessions WHERE token_hash = ? LIMIT 1")
        .bind(await sha256Hex(token))
        .first();
      if (row && (!row.expires_at || row.expires_at >= new Date().toISOString())) {
        return json(await accountPayload(env, row.user_email || "", row.user_sub || "", row.id));
      }
    }
    const session = await getSession(env.DB, cookieHeader);
    if (!session) return json({ signedIn: false }, 401);
    return json(await accountPayload(env, session.email, session.sub, session.id));
  }

  if (path === "/api/auth/logout" && (method === "POST" || method === "GET")) {
    const cookieHeader = request.headers.get("Cookie");
    const token = getCookie(cookieHeader, "shipsite_session") || "";
    if (token) {
      await env.DB.prepare("DELETE FROM shipsite_sessions WHERE token_hash = ?").bind(await sha256Hex(token)).run();
    }
    await deleteSession(env.DB, cookieHeader);
    const clear = (name) =>
      `${name}=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; Secure; SameSite=Lax`;
    const wantsHtml = (request.headers.get("Accept") || "").includes("text/html");
    const response = wantsHtml ? redirect("/", 303) : json({ ok: true });
    response.headers.append("Set-Cookie", clear("shipsite_session"));
    response.headers.append("Set-Cookie", clear("shipsite_session_hint"));
    response.headers.append("Set-Cookie", clear("sid"));
    return response;
  }

  return null;
}

function hasGoogle(env) {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** { signedIn, user, plan, subscription } for an authenticated visitor: the plan tier (or
 *  "free"), with subscription true while an active shipsite_subscriptions row stands. */
async function accountPayload(env, email, userSub, sessionKey) {
  let plan = "free";
  let subscription = false;
  if (env.DB) {
    try {
      const sub = await env.DB.prepare(
        "SELECT tier FROM shipsite_subscriptions WHERE (buyer_sub = ? OR buyer_email = ?) AND status IN ('active','trialing') ORDER BY updated_at DESC LIMIT 1"
      ).bind(userSub || "", email || "").first();
      if (sub) {
        plan = sub.tier || plan;
        subscription = true;
      } else {
        const ent = await env.DB.prepare(
          "SELECT tier FROM plans WHERE session_id = ? AND status = 'active' LIMIT 1"
        ).bind(sessionKey || "").first();
        if (ent && ent.tier) plan = ent.tier;
      }
    } catch {
      // Tables a migration has not created yet: the account itself still answers, free.
    }
  }
  return {
    signedIn: true,
    user: { email: email || "", name: email ? email.split("@")[0] : "", picture: "" },
    plan,
    subscription,
  };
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