// Public, NON-SECRET feature flags for the request page.
// Populate only after a private Cloudflare staging Worker has passed tests.
// Never put TURNSTILE_SECRET, HMAC keys, PayPal credentials or owner tokens here.
export const REQUEST_CONFIG=Object.freeze({
 enabled:false,
 endpoint:"/api/custom-orders",
 turnstileSiteKey:"0x4AAAAAAGhRUKFJvEMHNCC5"
});
