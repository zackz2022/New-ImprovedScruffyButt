-- The existing sandbox schema can also be initialized on an empty rehearsal DB.
CREATE TABLE IF NOT EXISTS sandbox_paypal_asana_links (
  purchase_order TEXT PRIMARY KEY NOT NULL,
  asana_task_gid TEXT NOT NULL UNIQUE,
  asana_project_gid TEXT NOT NULL,
  project_total_cents INTEGER NOT NULL CHECK(project_total_cents >= 0),
  deposit_expected_cents INTEGER NOT NULL CHECK(deposit_expected_cents >= 0),
  final_balance_expected_cents INTEGER NOT NULL CHECK(final_balance_expected_cents >= 0),
  paypal_deposit_invoice_id TEXT UNIQUE,
  paypal_final_invoice_id TEXT UNIQUE,
  deposit_status TEXT NOT NULL DEFAULT 'unverified' CHECK(deposit_status IN ('unverified', 'verified_paid')),
  final_status TEXT NOT NULL DEFAULT 'unverified' CHECK(final_status IN ('unverified', 'verified_paid')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK(project_total_cents = deposit_expected_cents + final_balance_expected_cents)
);
