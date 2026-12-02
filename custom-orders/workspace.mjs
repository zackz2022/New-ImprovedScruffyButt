import { receiveTallyTest } from "./tally-intake.mjs";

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
    if (url.hostname === env.INTAKE_TEST_HOST) return receiveTallyTest(request, env);
    if (url.hostname !== env.WORKSPACE_HOST) return new Response("Not found", { status: 404, headers });
    if (!await isOwner(request, env)) return new Response("Access denied", { status: 403, headers });
    if (!["GET", "HEAD"].includes(request.method)) return new Response("Method not allowed", {
      status: 405, headers: { ...headers, Allow: "GET, HEAD" }
    });
    if (url.pathname === "/setup/tally") {
      if (!env.TALLY_TEST_SECRET || !env.INTAKE_TEST_HOST || !env.TALLY_TEST_FORM_ID) {
        return new Response("Tally test setup is unavailable.", { status: 503, headers });
      }
      const body = `<!doctype html><html lang="en"><meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1"><title>Tally test setup</title>
      <style>body { background:#100c13; color:#fff6ef; margin:2rem auto; width:min(92%,42rem); font:1rem/1.6 system-ui,sans-serif; }
      h1 { color:#f5d57a; } input { width:100%; box-sizing:border-box; padding:.5rem; } a { color:#f5d57a; }</style>
      <main><h1>Tally test setup</h1><p>Use these values on the Custom Orders Intake Test form only.</p>
      <p><label>Endpoint URL<input readonly value="https://${escapeHtml(env.INTAKE_TEST_HOST)}/tally"></label></p>
      <p><label>Signing secret<input readonly value="${escapeHtml(env.TALLY_TEST_SECRET)}" autocomplete="off" spellcheck="false"></label></p>
      <p>Keep this value private. Paste it directly into the Tally webhook signing secret field.</p>
      <p><a href="https://tally.so/forms/${escapeHtml(env.TALLY_TEST_FORM_ID)}/integrations">Open test form integrations</a></p>
      <p><a href="/">Back to Custom Orders</a></p></main></html>`;
      return new Response(request.method === "HEAD" ? null : body, {
        headers: { ...headers, "Content-Type": "text/html; charset=UTF-8" }
      });
    }
    if (url.pathname !== "/") return new Response("Not found", { status: 404, headers });

    let leads;
    try {
      ({ results: leads } = await env.ORDERS.prepare(
        "SELECT title FROM custom_order_leads WHERE source IN ('sample', 'tally-test') ORDER BY submitted_at DESC LIMIT 30"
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
      <p>Scruffy Butt Digital Designs</p><p><a style="color:#f5d57a" href="/setup/tally">Tally test setup</a></p>
      <h2>New leads</h2><p>This workspace is set up for sample inquiries.</p>
      ${leads.length ? `<ul>${leads.map(({ title }) => `<li><strong>New lead</strong><br>${escapeHtml(title)}</li>`).join("")}</ul>` : "<p>No sample inquiries yet.</p>"}
      </main></body></html>`;
    return new Response(request.method === "HEAD" ? null : body, {
      headers: { ...headers, "Content-Type": "text/html; charset=UTF-8" }
    });
  }
};
