(() => {
  const endpoint = ""; // Set the verified review endpoint before enabling this feature.
  if (!endpoint) return;

  const reviewLinks = document.querySelectorAll("[data-review-link]");
  const summary = document.getElementById("reviews-summary");
  const entries = document.getElementById("reviews-list");
  const more = document.getElementById("reviews-more");
  const feedbackForm = document.getElementById("checkout-feedback");
  const status = document.getElementById("feedback-status");
  const photoField = document.getElementById("feedback-photo-field");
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
      if (photoField) photoField.hidden = !data.acceptsPhoto;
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
  function openFeedback(reviewToken) {
    token = reviewToken;
    feedbackForm.reset();
    displayName.hidden = true;
    status.textContent = "";
    feedbackForm.hidden = !token;
  }

  document.addEventListener("bookstore:verified-checkout", event => openFeedback(event.detail));
  if (summary) {
    const invitation = new URLSearchParams(location.hash.slice(1)).get("review");
    if (invitation && /^[a-f0-9]{64}\.live\.\d{10}\.[a-f0-9]{64}$/.test(invitation)) openFeedback(invitation);
  }

  feedbackForm.addEventListener("submit", async event => {
    event.preventDefault();
    if (!token) return;
    const button = feedbackForm.querySelector("button[type='submit']");
    button.disabled = true;
    status.textContent = "Sending your feedback…";
    const fields = new FormData(feedbackForm);
    try {
      const values = {
        token,
        stars: Number(fields.get("stars")),
        feedback: fields.get("feedback"),
        sharePublicly: publicChoice.checked,
        displayName: publicChoice.checked ? fields.get("displayName") : ""
      };
      const photo = fields.get("photo");
      let body = JSON.stringify(values);
      let headers = { "Content-Type": "application/json" };
      if (photo instanceof File && photo.size) {
        if (photo.size > 5 * 1024 * 1024) throw new Error("Choose a picture up to 5 MB.");
        const upload = new FormData();
        for (const [key, value] of Object.entries(values)) upload.set(key, String(value));
        upload.set("photo", photo);
        body = upload;
        headers = undefined;
      }
      const response = await fetch(endpoint, { method: "POST", credentials: "omit", headers, body });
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
