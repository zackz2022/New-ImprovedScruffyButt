// Public, nonsecret preview settings only.
// Keep disabled until isolated Worker, Turnstile, sandbox D1, and staging hostname are configured.
// NEVER place API credentials, private Asana IDs, email tokens or customer data here.
window.SBDD_JOURNEY_CONFIG = Object.freeze({
  enabled: false,
  apiBase: "", // HTTPS API origin, e.g. https://your-preview-worker.example.com
  turnstileSiteKey: ""
});
