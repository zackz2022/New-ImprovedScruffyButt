(() => {
  const endpoint = document.currentScript?.dataset.endpoint;
  if (!endpoint) return;

  const reviewLinks = document.querySelectorAll("[data-review-link]");
  const summary = document.getElementById("reviews-summary");
  const entries = document.getElementById("reviews-list");
  const more = document.getElementById("reviews-more");
  const feedbackForm = document.getElementById("checkout-feedback");
  const status = document.getElementById("feedback-status");
  let token;
  let next;

  async function readReviews(append = false) {
    const url = new URL(endpoint);
    if (!summary) url.searchParams.set("summary", "1");
    if (append && next) url.searchParams.set("before", next);
    try {
      const response = await fetch(url, { credentials: "omit" });
      if (!response.ok) throw new Error("Reviews are unavailable");
      const data = await response.json();
      if (data.publicCount) reviewLinks.forEach(link => { link.hidden = false; });
      if (!summary) return;
      if (!data.publicCount) {
        summary.textContent = "Customer reviews will appear here as soon as one is published.";
        return;
      }
      document.getElementById("reviews-explanation").hidden = false;
      summary.textContent = `${Number(data.averageStars).toFixed(1)} out of 5 · ${data.ratingCount} verified ${data.ratingCount === 1 ? "rating" : "ratings"}`;
      for (const entry of data.reviews) {
        const card = document.createElement("li");
        card.className = "resource-card";
        const author = document.createElement("h2");
        author.textContent = entry.display_name;
        const stars = document.createElement("p");
        stars.textContent = `${"★".repeat(entry.stars)}${"☆".repeat(5 - entry.stars)}`;
        stars.className = "review-stars";
        stars.setAttribute("aria-label", `${entry.stars} of 5 stars`);
        card.append(author, stars);
        if (entry.feedback) {
          const comment = document.createElement("p");
          comment.className = "review-comment";
          comment.textContent = entry.feedback;
          card.append(comment);
        }
        entries.append(card);
      }
      next = data.next;
      more.hidden = !next;
    } catch {
      if (summary) summary.textContent = "Customer reviews are temporarily unavailable.";
    }
  }

  more?.addEventListener("click", () => {
    more.disabled = true;
    readReviews(true).finally(() => { more.disabled = false; });
  });
  if (reviewLinks.length || summary) readReviews();

  if (!feedbackForm) return;
  const displayName = feedbackForm.querySelector("[data-display-name]");
  const publicChoice = feedbackForm.querySelector("[name='sharePublicly']");
  publicChoice.addEventListener("change", () => { displayName.hidden = !publicChoice.checked; });
  document.addEventListener("bookstore:verified-checkout", event => {
    token = event.detail;
    feedbackForm.reset();
    displayName.hidden = true;
    status.textContent = "";
    feedbackForm.hidden = !token;
  });

  feedbackForm.addEventListener("submit", async event => {
    event.preventDefault();
    if (!token) return;
    const button = feedbackForm.querySelector("button[type='submit']");
    button.disabled = true;
    status.textContent = "Sending your feedback…";
    const fields = new FormData(feedbackForm);
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        credentials: "omit",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token,
          stars: Number(fields.get("stars")),
          feedback: fields.get("feedback"),
          sharePublicly: publicChoice.checked,
          displayName: publicChoice.checked ? fields.get("displayName") : ""
        })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "There was a problem sending your feedback.");
      token = undefined;
      feedbackForm.hidden = true;
      status.textContent = result.published
        ? "Thank you. Your review is now visible on the customer reviews page."
        : "Thank you for sharing your feedback with us.";
      if (result.published) readReviews();
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : "There was a problem sending your feedback.";
    } finally {
      button.disabled = false;
    }
  });
})();
