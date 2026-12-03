(() => {
  const endpoint = ""; // Set the verified analytics endpoint before enabling this feature.
  if (!endpoint || navigator.globalPrivacyControl || navigator.doNotTrack === "1") return;

  const page = location.pathname;
  const visitKey = "scruffy-store-visit";
  const visitTimeout = 30 * 60 * 1000;
  const utcDay = time => new Date(time).toISOString().slice(0, 10);

  function send(event, bookId) {
    fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "omit",
      keepalive: true,
      body: JSON.stringify({ event, page, bookId })
    }).catch(() => {});
  }

  function markActivity() {
    const now = Date.now();
    try {
      const then = Number(sessionStorage.getItem(visitKey));
      if (!then || now - then >= visitTimeout || utcDay(then) !== utcDay(now)) send("visit");
      sessionStorage.setItem(visitKey, String(now));
    } catch {
      // Page views still work when the browser disables session storage.
    }
  }

  markActivity();
  send("page_view");
  document.addEventListener("click", event => {
    if (!event.isTrusted || !event.target.closest?.("a[href], button, summary, input[type=submit]")) return;
    markActivity();
    send("click");
  });
  document.addEventListener("bookstore:activity", event => {
    const { type, bookId } = event.detail;
    send(type, bookId);
  });
})();
