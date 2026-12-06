-- The transaction ledger keeps the gross PayPal amount. Subtract the verified
-- invoice-level tip once when calculating the credit against the approved PO.
ALTER TABLE journey_payment_invoices
  ADD COLUMN verified_tip_cents INTEGER NOT NULL DEFAULT 0 CHECK(verified_tip_cents >= 0);
