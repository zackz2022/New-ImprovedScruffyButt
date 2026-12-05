import { agreementStatus, handleAgreement } from "./agreements.mjs";
import { decisionStatus, renderAnswers, reviewLead } from "./lead-decisions.mjs";
import { receiveResend } from "./resend-intake.mjs";
import { sendAgreementEmail } from "./agreement-email.mjs";
import { projectCloseout } from "./project-closeout.mjs";
import { handlePayPalEvent } from "./payment-webhook.mjs";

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

function renderLead(lead) {
  const title = escapeHtml(lead.title);
  if (lead.source !== "tally-live") return `<li><strong>Sample lead</strong><br>${title}</li>`;

  const status = lead.decision === "approve"
    ? agreementStatus({ owner: lead.owner_signed, customer: lead.customer_signed })
    : decisionStatus(lead.decision);
  return `<li><strong>${escapeHtml(status)}</strong><br>${title}
    <br><time datetime="${escapeHtml(lead.submitted_at)}">${escapeHtml(lead.submitted_at.slice(0, 10))}</time>
    <p><a href="/leads/${encodeURIComponent(lead.source_id)}">Open inquiry</a></p>
    <details><summary>View inquiry</summary>${renderAnswers(lead, escapeHtml)}
    </details></li>`;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.hostname === env.INTAKE_TEST_HOST) {
      if (url.pathname === "/webhooks/paypal-invoices") return handlePayPalEvent(request, env);
      if (url.pathname === "/webhooks/resend") return receiveResend(request, env);
      // Retired third-party intake endpoints do not accept submissions.
      return new Response("Not found", { status: 404, headers });
    }
    if (url.hostname !== env.WORKSPACE_HOST) return new Response("Not found", { status: 404, headers });
    if (!await isOwner(request, env)) return new Response("Access denied", { status: 403, headers });
    const projectRoute = /^\/leads\/([A-Za-z0-9_-]{1,100})\/project(?:\/(rights\.pdf|completion\.txt|signed-agreement\.pdf|invoice-summary\.pdf))?$/.exec(url.pathname);
    if (projectRoute) {
      const formHeaders = { ...headers, "Content-Security-Policy": headers["Content-Security-Policy"].replace("form-action 'none'", "form-action 'self'") };
      try {
        return await projectCloseout(request, env, projectRoute[1], projectRoute[2], formHeaders, escapeHtml);
      } catch {
        return new Response("Project closeout is temporarily unavailable.", { status: 503, headers });
      }
    }
    const emailRoute = /^\/leads\/([A-Za-z0-9_-]{1,100})\/agreement\/email$/.exec(url.pathname);
    if (emailRoute && request.method === "POST") {
      try {
        return await sendAgreementEmail(request, env, emailRoute[1], headers);
      } catch {
        return new Response("Resend did not confirm the agreement email. Check Resend or try again.", { status: 503, headers });
      }
    }
    const leadRoute = /^\/leads\/([A-Za-z0-9_-]{1,100})$/.exec(url.pathname);
    if (leadRoute && ["GET", "HEAD", "POST"].includes(request.method)) {
      const reviewHeaders = {
        ...headers, "Content-Security-Policy": headers["Content-Security-Policy"].replace("form-action 'none'", "form-action 'self'")
      };
      try {
        return await reviewLead(request, env, leadRoute[1], reviewHeaders, escapeHtml);
      } catch {
        return new Response("Inquiry is temporarily unavailable.", { status: 503, headers });
      }
    }
    const agreementRoute = /^\/leads\/([A-Za-z0-9_-]{1,100})\/agreement\/(owner|customer)$/.exec(url.pathname);
    if (agreementRoute && ["GET", "HEAD", "POST"].includes(request.method)) {
      try {
        return await handleAgreement(request, env.ORDERS, agreementRoute[1], agreementRoute[2], headers);
      } catch {
        return new Response("Agreement filing is temporarily unavailable.", { status: 503, headers });
      }
    }
    if (!["GET", "HEAD"].includes(request.method)) return new Response("Method not allowed", {
      status: 405, headers: { ...headers, Allow: "GET, HEAD" }
    });
    if (url.pathname !== "/") return new Response("Not found", { status: 404, headers });

    let leads;
    try {
      ({ results: leads } = await env.ORDERS.prepare(
        `SELECT leads.source, leads.source_id, leads.title, leads.submitted_at, details.answers, latest.decision,
           owner.recorded_at AS owner_signed, customer.recorded_at AS customer_signed
         FROM custom_order_leads AS leads
         LEFT JOIN custom_order_lead_details AS details USING (source, source_id)
         LEFT JOIN custom_order_lead_decisions AS latest
           ON latest.source = leads.source AND latest.source_id = leads.source_id
           AND latest.revision = (
             SELECT MAX(revision) FROM custom_order_lead_decisions
             WHERE source = leads.source AND source_id = leads.source_id
           )
         LEFT JOIN custom_order_agreements AS owner
           ON owner.source = leads.source AND owner.source_id = leads.source_id AND owner.revision = latest.revision AND owner.party = 'owner'
         LEFT JOIN custom_order_agreements AS customer
           ON customer.source = leads.source AND customer.source_id = leads.source_id AND customer.revision = latest.revision AND customer.party = 'customer'
         WHERE leads.source IN ('sample', 'tally-test', 'tally-live')
         ORDER BY CASE WHEN leads.source = 'tally-live' THEN 0 ELSE 1 END, leads.submitted_at DESC
         LIMIT 30`
      ).all());
    } catch {
      return new Response("Order workspace is temporarily unavailable.", { status: 503, headers });
    }

    const newLeads = leads.filter(lead => !lead.decision);
    const reviewed = leads.filter(lead => lead.decision);
    const renderList = rows => `<ul>${rows.map(lead => renderLead(lead)).join("")}</ul>`;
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
      <p>Scruffy Butt Digital Designs</p><p>New first-party intake is in private development. Historical requests remain accessible.</p>
      <h2>New leads</h2>
      ${newLeads.length ? renderList(newLeads) : "<p>No new inquiries.</p>"}
      ${reviewed.length ? `<h2>Reviewed inquiries</h2>${renderList(reviewed)}` : ""}
      </main></body></html>`;
    return new Response(request.method === "HEAD" ? null : body, {
      headers: { ...headers, "Content-Type": "text/html; charset=UTF-8" }
    });
  }
};
