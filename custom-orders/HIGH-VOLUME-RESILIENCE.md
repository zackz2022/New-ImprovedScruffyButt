# High-volume traffic resilience — preview only

Cloudflare Queues is a buffering layer, not a guarantee of unlimited
capacity. This design is for **direct Scruffy Butt website requests**,
not Tally. No production routes or queues were created by this commit.

## Planned pipeline

1. **Cloudflare WAF / bot screening:** per-IP and per-session abuse
   controls, origin validation, CSRF protection, strict request size
   limit and input validation. IP is an audit signal, NOT order identity.
2. **Fast ingress:** authenticate request, obtain a server-generated
   submission ID, and durably persist the private request payload plus
   a UNIQUE idempotency key in D1. Do not use `waitUntil()` as the sole
   queue publish method. Return 202 Accepted only after a durable
   submission is confirmed and its queue handoff is confirmed, or after
   the documented recovery mechanism has been verified.
3. **Cloudflare Queue:** publish only an opaque task ID. The customer
   name, address, IP, agreement, signatures and payment details never
   belong in queue messages. If enqueue fails, return a controlled
   `ORDER_BACKPRESSURE` response, preserve any durable pending task,
   and allow safe retries of that same idempotency key.
4. **Bounded consumers:** small batches and a configured maximum
   concurrency, initially suggest max_batch_size=5 and
   max_concurrency=4 until real load testing confirms D1 and
   downstream capacity. PDF assembly, Resend and PayPal should use
   separately bounded work pools as needed.
5. **Idempotent jobs:** a D1 job record identifies each request.
   Each side effect (PO creation, file write, invoice creation,
   verified payment, outgoing email) must have its own atomic
   idempotency key and server-owned state before production. Leases
   reduce duplicate work, but they do NOT make external payments or
   emails exactly once by themselves.
6. **Retries & dead letter queue:** retry transient failures with
   backoff. Exhausted jobs go to a separately secured DLQ and
   require owner alert / recovery. Do not automatically replace
   conflicting PO numbers or mutate signed records.
7. **Monitoring:** track queue depth, oldest message age,
   errors, retries, DLQ count, processing duration p50/p95/p99,
   429/503 response rate, storage failures and owner alert delivery.
   Tune concurrency based on downstream success and latency.
8. **Recovery:** build a reconciliation job for persisted `pending`
   tasks stranded after an interrupted publish, and for orphaned
   processing leases; verify no duplicate side effects on replay.
9. **Capacity testing:** simulate simultaneous 100, 1,000 and
   10,000 synthetic submissions, failed D1 writes, queue capacity,
   duplicate retries, and a Resend/PayPal outage in an isolated test
   environment. Never load-test the live website without approval.

Cloudflare's Oct 2026 published queue limits include a maximum
**5,000 messages/second per queue**, 128 KB per message, and a
25 GB per-queue backlog; these are platform limits, not throughput
commitments for this application. A queue send may fail with
Too Many Requests or Storage Limit Exceeded. Do not promise
unlimited or one-second completion. Buffering keeps fast intake
separate from slower document and payment processing.

## Staged files

- `high-volume-queue.mjs` — opaque-job producer/consumer helpers;
  per-task lease, bounded batch-friendly flow, controlled backpressure
- `high-volume-queue-schema.sql` — private D1 task registry
- `high-volume-queue.test.mjs` — fake 30-task concurrency exercise

## NOT READY TO DEPLOY

No first-party ingress handler, deployed Cloudflare Queue binding,
restricted R2 payload persistence, recovery sweeper, durable DLQ owner
notification, lease renewal/fencing, rate-limit rules or realistic load
testing have been completed. This module **must not** be wired to
live customer processing until those pieces and the D1 migration are
in place, including independent verification of PDF/signature/PayPal
idempotency. Keep the current live checkout configuration unchanged.
