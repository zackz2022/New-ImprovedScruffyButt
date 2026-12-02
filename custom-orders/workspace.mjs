const ascii = new TextEncoder();
const decode = new TextDecoder();

function base64UrlBytes(value) {
  if (!/^[\w-]+$/.test(value)) throw new Error("Invalid token");
  return Uint8Array.from(atob(value.replaceAll("-", "+").replaceAll("_", "/")), byte => byte.charCodeAt(0));
}

async function isOwner(request, env) {
  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token || token.length > 8192) return false;

  try {
    const parts = token.split(".");
    if (parts.length !== 3) return false;
    const [header, payload, signature] = parts;
    const { alg, kid } = JSON.parse(decode.decode(base64UrlBytes(header)));
    if (alg !== "RS256" || typeof kid !== "string") return false;
    const claims = JSON.parse(decode.decode(base64UrlBytes(payload)));
    const now = Date.now() / 1000;
    if (claims.iss !== env.ACCESS_ISSUER || !Array.isArray(claims.aud) ||
        !claims.aud.includes(env.ACCESS_AUDIENCE) || claims.email !== env.OWNER_EMAIL ||
        !Number.isFinite(claims.exp) || claims.exp <= now ||
        (claims.nbf !== undefined && (!Number.isFinite(claims.nbf) || claims.nbf > now))) return false;

    const response = await fetch(`${env.ACCESS_ISSUER}/cdn-cgi/access/certs`, {
      signal: AbortSignal.timeout(5000)
    });
    if (!response.ok) return false;
    const { keys } = await response.json();
    const jwk = keys.find(key => key.kid === kid && key.kty === "RSA");
    if (!jwk) return false;
    const key = await crypto.subtle.importKey("jwk", jwk, {
      name: "RSASSA-PKCS1-v1_5", hash: "SHA-256"
    }, false, ["verify"]);
    return await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, base64UrlBytes(signature), ascii.encode(`${header}.${payload}`));
  } catch {
    return false;
  }
}

const headers = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
};

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.hostname !== env.WORKSPACE_HOST) return new Response("Not found", { status: 404, headers });
    if (!await isOwner(request, env)) return new Response("Access denied", { status: 403, headers });
    if (!["GET", "HEAD"].includes(request.method)) return new Response("Method not allowed", {
      status: 405, headers: { ...headers, Allow: "GET, HEAD" }
    });
    if (url.pathname !== "/") return new Response("Not found", { status: 404, headers });

    let leads;
    try {
      ({ results: leads } = await env.ORDERS.prepare(
        "SELECT title FROM custom_order_leads WHERE source = 'sample' ORDER BY submitted_at DESC LIMIT 30"
      ).all());
    } catch {
      return new Response("Order workspace is temporarily unavailable.", { status: 503, headers });
    }

    const body = `<!doctype html><html lang="en"><head><meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <title>Custom Orders | Scruffy Butt Digital Designs</title>
      <style>
      * { box-sizing: border-box; }
      body { margin: 0; background: #100c13; color: #fff6ef; font: 1rem/1.6 system-ui, sans-serif; }
      main { width: min(92%, 42rem); margin: 3rem auto; }
      h1, h2, strong { color: #f5d57a; }
      ul { padding: 0; list-style: none; }
      li { background: #241520; border: 1px solid #9f7443; padding: 1rem; border-radius: .65rem; }
      </style></head><body><main><h1>Custom Orders</h1>
      <p>Scruffy Butt Digital Designs</p>
      <h2>New leads</h2><p>This workspace contains a sample inquiry. Client intake is still being set up.</p>
      ${leads.length ? `<ul>${leads.map(({ title }) => `<li><strong>New lead</strong><br>${escapeHtml(title)}</li>`).join("")}</ul>` : "<p>No sample inquiries yet.</p>"}
      </main></body></html>`;
    return new Response(request.method === "HEAD" ? null : body, {
      headers: { ...headers, "Content-Type": "text/html; charset=UTF-8" }
    });
  }
};
