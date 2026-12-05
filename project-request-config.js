// Deployment-specific native request settings. Keep disabled until sandbox
// origin, Cloudflare Turnstile, Worker endpoint and signed intake are tested.
// NEVER put secrets in this public file.
globalThis.SCRUFFY_PROJECT_INTAKE = Object.freeze({
  enabled: false,
  endpoint: "https://journey-sandbox.scruffybuttdigitaldesigns.com/api/project-journey/intake",
  siteKey: "0x4AAAAAAGgwpr8UR5OhpwXB"
});
