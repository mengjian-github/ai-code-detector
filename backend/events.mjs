// POST /api/_site/events — the site's own first-party event record (plan
// owner-accounts.md "Events"). One helper answers every event the browser
// reports through lib/shipsite-events.ts / components/SiteEvents.tsx.
//
// The record lives in the Worker's own D1 (binding DB, database_name
// "<site>-events", migrations/0002_shipsite_events.sql): never BILLING_DB,
// never another site's database, never a preview database in production.
// This endpoint only inserts. A 90-day cleanup is a separate, explicitly
// authorized job — never a side effect of an event insert. No trigger, no
// delete, nothing runs in a transaction the caller cannot see.

// The site's event names (lib/shipsite-events.ts). The server refuses any
// name outside this list with a 400: a browser can send anything, and an
// unknown name must never reach the record.
const EVENT_NAMES = new Set([
  "task_start",
  "task_complete",
  "export",
  "cta_click",
  "checkout_started",
  "purchase",
  "sample_load",
  "similarity_start",
  "similarity_complete",
  "page_view",
]);

// Server-only names the plan lets only the Worker's own code write. The
// browser must never create them (owner-accounts.md "Events").
const SERVER_ONLY = new Set([
  "checkout_started",
  "purchase",
  "refund",
  "paid_task",
  "checkout_completed",
]);

const MAX_PATH = 512;
const MAX_SID = 64;
const MAX_PROPS = 4096;

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

/** id "evt_" + 16 lowercase hex characters (owner-accounts.md "Events"). */
function eventId() {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  let hex = "";
  for (const byte of bytes) hex += byte.toString(16).padStart(2, "0");
  return `evt_${hex}`;
}

/** JSON or text body; both the kit's fetch and its sendBeacon arrive here. */
async function readBody(request) {
  const text = await request.text();
  if (!text) return { ok: false, error: "invalid_body" };
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, error: "invalid_body" };
  }
}

/** Only plain scalar props: no prototypes, no nested objects, size-capped. */
function cleanProps(raw) {
  if (raw == null) return {};
  if (typeof raw !== "object" || Array.isArray(raw)) return {};
  const out = {};
  for (const [key, value] of Object.entries(raw)) {
    if (key === "__proto__" || key === "constructor" || key === "prototype") continue;
    if (typeof value === "string" || typeof value === "boolean" ||
        (typeof value === "number" && Number.isFinite(value))) {
      out[key] = value;
    }
  }
  return out;
}

function validSid(value) {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_SID && /^[A-Za-z0-9_-]+$/.test(value);
}

/**
 * One POST per event: { name, path, props, sid }.
 * 202 when the row is stored (a beacon's answer is never read, so 2xx),
 * 400 for a body or name it refuses, 500 only when the record fails.
 * @param {Request} request
 * @param {{ DB?: { prepare: Function } | null | undefined }} env
 * @returns {Promise<Response>}
 */
export async function handleSiteEvent(request, env) {
  if (request.method !== "POST") {
    return json({ error: "method_not_allowed" }, 405);
  }
  const body = await readBody(request);
  if (!body.ok) return json({ error: body.error }, 400);

  const name = typeof body.value?.name === "string" ? body.value.name.trim() : "";
  if (!EVENT_NAMES.has(name)) return json({ error: "unknown_event" }, 400);
  if (SERVER_ONLY.has(name)) return json({ error: "server_only_event" }, 400);

  const rawPath = typeof body.value?.path === "string" ? body.value.path : "";
  const path = rawPath.slice(0, MAX_PATH) || "/";
  const props = cleanProps(body.value?.props);
  if (JSON.stringify(props).length > MAX_PROPS) return json({ error: "invalid_props" }, 400);
  const sid = validSid(body.value?.sid) ? body.value.sid : "";

  if (!env?.DB) return json({ error: "events_storage_unavailable" }, 503);

  try {
    await env.DB
      .prepare("INSERT INTO shipsite_events (id, name, path, props, occurred_at, sid) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(eventId(), name, path, JSON.stringify(props), new Date().toISOString(), sid)
      .run();
  } catch (error) {
    return json({ error: "events_storage_unavailable", detail: String(error?.message ?? error) }, 503);
  }
  return json({ ok: true }, 202);
}
