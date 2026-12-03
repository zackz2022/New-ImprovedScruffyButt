---
name: scruffy-workflow-qa
description: Test Scruffy Butt orders, integration failures and release readiness without live recipients.
---

# Scruffy Workflow Qa

Run node custom-orders/project-workflow.test.mjs and node service-checkout.test.mjs before a workflow preview. Verify duplicate intake/reply handling, stale revisions, Section 4 before final settlement, wrong PO/partial payment rejection, both release gates, and no unexpected provider sends. Distinguish local provider mocks from a hosted sandbox trial. Link test results from the release checklist.
