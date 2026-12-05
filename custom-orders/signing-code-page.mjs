// Server-rendered, private customer signing-code entry page.
// Not registered as a public route. Trusted router must first validate a
// short-lived, HttpOnly, SameSite session bound to the correct invite.
const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, c =>
  ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const safePost = value => typeof value === "string" &&
  /^\/signing\/verify-code$/.test(value);
const validCsrf = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const allowedStates = new Set(["entry","incorrect","expired","locked","verified"]);
export function renderPrivateSigningCodePage({
  purchaseOrder, revision, maskedEmail, csrfToken, action = "/signing/verify-code",
  state = "entry"
}) {
  if (!/^SBDD-\d{4}-[A-Z0-9]{8}$/.test(purchaseOrder ?? "") ||
      !Number.isSafeInteger(revision) || revision < 1 ||
      typeof maskedEmail !== "string" || maskedEmail.length > 180 ||
      !maskedEmail.includes("@") || !validCsrf(csrfToken) ||
      !safePost(action) || !allowedStates.has(state)) throw new TypeError("Invalid private verification page");
  const label = {
    entry:"Enter the eight-digit verification code emailed to you.",
    incorrect:"That code could not be verified. Check it and try again.",
    expired:"This verification code has expired. Request a new invitation from Scruffy Butt Digital Designs.",
    locked:"This invitation cannot accept more attempts. Contact Scruffy Butt Digital Designs.",
    verified:"Email verification completed. Continue only through your secure signing session."
  }[state];
  const disabled = ["expired","locked","verified"].includes(state);
  const form = disabled ? "" : `<form method="post" action="${escapeHtml(action)}" autocomplete="off">
    <input type="hidden" name="csrf" value="${escapeHtml(csrfToken)}">
    <label for="code">Verification code</label>
    <input id="code" name="code" type="text" inputmode="numeric" pattern="[0-9]{8}"
      minlength="8" maxlength="8" autocomplete="one-time-code" required
      aria-describedby="code-help" placeholder="00000000">
    <p id="code-help">Eight numbers. The code expires after 10 minutes and can be tried up to five times.</p>
    <button type="submit">Verify email</button>
  </form>`;
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow,noarchive">
<title>Verify your email | Scruffy Butt Digital Designs</title>
<style>
:root{color-scheme:dark;font-family:system-ui,-apple-system,"Segoe UI",sans-serif}
*{box-sizing:border-box}body{margin:0;min-height:100vh;background:#100a10;color:#fff4fa}
main{width:min(100% - 2rem,35rem);margin:clamp(2rem,7vw,5rem) auto}
section{background:#24121e;border:1px solid #b88d4b;border-radius:1rem;padding:clamp(1.1rem,4vw,2rem)}
h1{color:#ff75bb;font-size:clamp(1.5rem,5vw,2rem)}p{line-height:1.55}
strong{color:#f4ce83}label{display:block;font-weight:700;margin:1.2rem 0 .4rem}
input{width:100%;min-height:3rem;border:1px solid #e8bb6a;border-radius:.55rem;padding:.7rem;
font-size:1.3rem;letter-spacing:.25rem;background:#fff;color:#171017}
button{width:100%;min-height:3rem;border:0;border-radius:.6rem;margin-top:1rem;
background:#f47ab7;color:#180e18;font-size:1rem;font-weight:800;cursor:pointer}
button:focus-visible,input:focus-visible{outline:3px solid #f4ce83;outline-offset:3px}
.note{font-size:.9rem;color:#f6d9e9}a{color:#f4ce83}
</style></head>
<body><main><section>
<h1>🐾 Verify your email</h1>
<p>Purchase order <strong>${escapeHtml(purchaseOrder)}</strong> · Agreement revision <strong>${revision}</strong></p>
<p>Code sent to: <strong>${escapeHtml(maskedEmail)}</strong></p>
<p role="status" aria-live="polite">${escapeHtml(label)}</p>
${form}
<p class="note">Your code is private. Scruffy Butt Digital Designs will never ask you to share it by phone or social media. This step does not charge your payment method or sign an agreement.</p>
</section></main></body></html>`;
  return new Response(html, {status:200,headers:{
    "Content-Type":"text/html; charset=utf-8",
    "Cache-Control":"private, no-store",
    "X-Content-Type-Options":"nosniff",
    "Referrer-Policy":"no-referrer",
    "X-Frame-Options":"DENY",
    "Content-Security-Policy":"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"
  }});
}
