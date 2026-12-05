-- Isolated Project Journey sandbox only. Preserve historical order rows.
-- Structured website selections live with the canonical Cloudflare PO.
ALTER TABLE journey_orders ADD COLUMN requested_work TEXT;
-- Legacy requests remain NULL; never invent service/add-on selections for them.
