---
name: scruffy-mail-and-notifications
description: Configure and verify Scruffy Butt Resend messages, callbacks, and owner workflow notifications.
---

# Scruffy Mail And Notifications

Keep regular Gmail separate from Resend transactional email. Use the verified sandbox sender and the owner as sole test recipient. Use distinct outbox keys keyed by PO, revision and message purpose. An accepted provider request is not proof of delivery; retry an uncertain send only inside the deduplication window. Route incoming signed PDFs by PO and revision and queue unmatched replies for review.
