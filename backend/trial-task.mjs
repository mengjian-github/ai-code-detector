// Server-only trial_task settlement for the platform measurement kit.
//
// One shipsite_events row per logical job, written by this Worker's own code
// at the job's final settlement — never accepted from a browser (the name is
// in SERVER_ONLY_EVENTS in backend/api.mjs). The only settlement point this
// site has with reliable server evidence is POST /api/checks: the Worker
// verifies the session server-side, persists the completed record itself and
// knows the entitlement it granted. Browser-side task_complete events are
// claims and are never used.
//
// Fields follow the measurement contract:
// - access   "free" | "paid", read from the actual entitlement reserved
//            (plans table incl. packs such as compare-pack), never inferred
//            from lane, page copy, price or the plan the page claims.
// - outcome  "ok" only for a usable delivery, "error" otherwise.
// - cost_micros actual total USD millionths including retries. This site's
//   jobs run in the visitor's browser; the Worker performs no paid compute,
//   so the actual cost is determinately 0, not unknown.
// - allowance the free tier's limit per 30 days (the pricing page's 6
//   side-by-side comparisons per month).
// - hit      1 on the single row where the account reaches that limit in the
//            trailing 30 days, else 0.
// - covered_from ISO only since measurement under this policy is continuous
//            and complete — coverage begins at each settlement instant.

const TRIAL_TASK = "trial_task";
const ALLOWANCE_WINDOW_DAYS = 30;
export const FREE_COMPARISON_ALLOWANCE = 6; // content/pricing.json free tier

export async function trialTaskEventId(projectId, jobId) {
  const payload = new TextEncoder().encode(JSON.stringify([TRIAL_TASK, projectId, jobId]));
  const digest = await crypto.subtle.digest("SHA-256", payload);
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return "evs_" + hex.slice(0, 16);
}

// Reads the account's actual reserved entitlement, packs included. Paid tiers
// are exactly the tiers the fulfillment path grants (backend/api.mjs
// PLAN_CATALOG); anything else — including no row — is free.
export async function accountAccess(env, sessionId) {
  if (!env.DB || !sessionId) return "free";
  try {
    const grant = await env.DB.prepare(
      "SELECT tier FROM plans WHERE session_id = ? AND status = 'active' LIMIT 1",
    ).bind(sessionId).first();
    const tier = String(grant?.tier || "free");
    return tier === "free" ? "free" : "paid";
  } catch {
    return "free";
  }
}

/**
 * Writes the one trial_task row for a settled job. Idempotent: the same
 * (projectId, jobId) always maps to the same event id and INSERT OR IGNORE
 * leaves an existing row untouched, so replays and retries add nothing.
 * Returns { settled: true, id, hit } or { settled: false, reason }.
 */
export async function settleTrialTask(env, { sessionId, jobId, access, outcome, costMicros }) {
  const projectId = env.SHIPSITE_PROJECT_ID;
  if (!projectId) return { settled: false, reason: "project_missing" };
  if (!env.DB) return { settled: false, reason: "db_unbound" };
  if (!jobId || !sessionId) return { settled: false, reason: "job_missing" };
  if (access !== "free" && access !== "paid") return { settled: false, reason: "bad_access" };
  if (outcome !== "ok" && outcome !== "error") return { settled: false, reason: "bad_outcome" };
  const cost = Math.round(Number(costMicros));
  if (!Number.isFinite(cost) || cost < 0) return { settled: false, reason: "bad_cost" };

  const id = await trialTaskEventId(String(projectId), String(jobId));
  const occurred = new Date().toISOString();
  const cutoff = new Date(Date.now() - ALLOWANCE_WINDOW_DAYS * 24 * 3600 * 1000).toISOString();

  // Jobs this account already settled inside the window (coverage starts with
  // this policy, so only rows written by it are counted).
  const prior = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM shipsite_events WHERE name = ? AND sid = ? AND occurred_at >= ?",
  ).bind(TRIAL_TASK, sessionId, cutoff).first();
  const count = Number(prior?.n || 0);
  const hit = count + 1 === FREE_COMPARISON_ALLOWANCE ? 1 : 0;

  const props = JSON.stringify({
    project: String(projectId),
    job_id: String(jobId),
    access,
    outcome,
    cost_micros: cost,
    allowance: FREE_COMPARISON_ALLOWANCE,
    hit,
    covered_from: occurred,
  });

  await env.DB.prepare(
    "INSERT OR IGNORE INTO shipsite_events (id, name, path, props, occurred_at, sid) VALUES (?, ?, '', ?, ?, ?)",
  ).bind(id, TRIAL_TASK, props, occurred, sessionId).run();

  return { settled: true, id, hit };
}
