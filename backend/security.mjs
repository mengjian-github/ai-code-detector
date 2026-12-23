export function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });
}

export function jsonError(code, message, status = 500) {
  return json({ error: code, message }, status);
}

export function redirect(location, status = 302) {
  return new Response(null, { status, headers: { location } });
}

export async function readBody(request) {
  const text = await request.text();
  if (!text) return {};
  try { return JSON.parse(text); } catch { return {}; }
}