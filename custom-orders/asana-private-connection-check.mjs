// Private server-side Asana credential check. Never expose as an unauthenticated route.
// This module has no side effects beyond authenticated GET requests to Asana.
const BASE = "https://app.asana.com/api/1.0";
function validGid(value) { return typeof value === "string" && /^\\d{10,30}$/.test(value); }

export async function checkAsanaConnection(env, fetcher = fetch) {
  const project = env?.ASANA_INTAKE_PROJECT_GID;
  const pat = env?.ASANA_PAT;
  if (!pat || !validGid(project)) return { ok: false, reason: "not-configured" };
  const headers = { Authorization: "Bearer " + pat, Accept: "application/json" };
  // No token, user identity, email, or response bodies are returned or logged.
  for (const path of ["/users/me", "/projects/" + project]) {
    let result;
    try {
      result = await fetcher(BASE + path, {
        method: "GET", headers, redirect: "error",
        signal: AbortSignal.timeout(6000)
      });
    } catch {
      return { ok: false, reason: "network-error" };
    }
    if (result.status === 401) return { ok: false, reason: "unauthorized" };
    if (result.status === 403) return { ok: false, reason: "forbidden" };
    if (!result.ok) return { ok: false, reason: "provider-error" };
  }
  return { ok: true, reason: "verified" };
}
