import { receiveTally } from "./tally-intake.mjs";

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

function renderLead(lead, formId) {
  const title = escapeHtml(lead.title);
  if (lead.source !== "tally-live") return `<li><strong>Sample lead</strong><br>${title}</li>`;

  const answers = lead.answers ? JSON.parse(lead.answers) : [];
  const entries = answers.map(([label, value]) => `<dt><strong>${escapeHtml(label)}</strong></dt><dd>${escapeHtml(value)}</dd>`).join("");
  return `<li><strong>New lead</strong><br>${title}
    <br><time datetime="${escapeHtml(lead.submitted_at)}">${escapeHtml(lead.submitted_at.slice(0, 10))}</time>
    <details><summary>View inquiry</summary>${entries ? `<dl>${entries}</dl>` : ""}
    <p><a href="https://tally.so/forms/${escapeHtml(formId)}/submissions">Open Tally submissions for attachments</a></p></details></li>`;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.hostname === env.INTAKE_TEST_HOST) return receiveTally(request, env);
    if (url.hostname !== env.WORKSPACE_HOST) return new Response("Not found", { status: 404, headers });
    if (!await isOwner(request, env)) return new Response("Access denied", { status: 403, headers });
    if (!["GET", "HEAD"].includes(request.method)) return new Response("Method not allowed", {
      status: 405, headers: { ...headers, Allow: "GET, HEAD" }
    });
    if (url.pathname === "/setup/tally" || url.pathname === "/setup/tally-live") {
      const isLive = url.pathname === "/setup/tally-live";
      const secret = isLive ? env.TALLY_LIVE_SECRET : env.TALLY_TEST_SECRET;
      const formId = isLive ? env.TALLY_LIVE_FORM_ID : env.TALLY_TEST_FORM_ID;
      const formName = isLive ? "Design Project Inquiry" : "Custom Orders Intake Test";
      const title = isLive ? "Live Tally setup" : "Tally test setup";
      const endpoint = isLive ? "/tally/live" : "/tally";
      if (!secret || !env.INTAKE_TEST_HOST || !formId) {
        return new Response("Tally setup is unavailable.", { status: 503, headers });
      }
      const body = `<!doctype html><html lang="en"><meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>
      <style>body { background:#100c13; color:#fff6ef; margin:2rem auto; width:min(92%,42rem); font:1rem/1.6 system-ui,sans-serif; }
      h1 { color:#f5d57a; } input { width:100%; box-sizing:border-box; padding:.5rem; } a { color:#f5d57a; }</style>
      <main><h1>${title}</h1><p>Use these values on the ${formName} form.</p>
      <p><label>Endpoint URL<input readonly value="https://${escapeHtml(env.INTAKE_TEST_HOST)}${endpoint}"></label></p>
      <p><label>Signing secret<input readonly value="${escapeHtml(secret)}" autocomplete="off" spellcheck="false"></label></p>
      <p>Keep this value private. Paste it directly into the Tally webhook signing secret field.</p>
      <p><a href="https://tally.so/forms/${escapeHtml(formId)}/integrations">Open form integrations</a></p>
      <p><a href="/">Back to Custom Orders</a></p></main></html>`;
      return new Response(request.method === "HEAD" ? null : body, {
        headers: { ...headers, "Content-Type": "text/html; charset=UTF-8" }
      });
    }
    if (url.pathname !== "/") return new Response("Not found", { status: 404, headers });

    let leads;
    try {
      ({ results: leads } = await env.ORDERS.prepare(
        `SELECT leads.source, leads.title, leads.submitted_at, details.answers
         FROM custom_order_leads AS leads
         LEFT JOIN custom_order_lead_details AS details USING (source, source_id)
         WHERE leads.source IN ('sample', 'tally-test', 'tally-live')
         ORDER BY CASE WHEN leads.source = 'tally-live' THEN 0 ELSE 1 END, leads.submitted_at DESC
         LIMIT 30`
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
      a { color: #f5d57a; }
      dd { margin: 0 0 .75rem; white-space: pre-wrap; overflow-wrap: anywhere; }
      li { background: #241520; border: 1px solid #9f7443; padding: 1rem; border-radius: .65rem; }
      </style></head><body><main><h1>Custom Orders</h1>
      <p>Scruffy Butt Digital Designs</p><p><a href="/setup/tally-live">Live Tally setup</a> · <a href="/setup/tally">Tally test setup</a></p>
      <h2>New leads</h2>
      ${leads.length ? `<ul>${leads.map(lead => renderLead(lead, env.TALLY_LIVE_FORM_ID)).join("")}</ul>` : "<p>No inquiries yet.</p>"}
      </main></body></html>`;
    return new Response(request.method === "HEAD" ? null : body, {
      headers: { ...headers, "Content-Type": "text/html; charset=UTF-8" }
    });
  }
};
