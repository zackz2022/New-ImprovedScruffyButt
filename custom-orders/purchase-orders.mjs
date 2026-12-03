export function reservePurchaseOrder(db, leadId, createdAt = new Date().toISOString()) {
  const number = `SBDD-${new Date(createdAt).getUTCFullYear()}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  return db.prepare(`
    INSERT INTO custom_order_purchase_orders (source, source_id, purchase_order, created_at)
    VALUES ('tally-live', ?, ?, ?) ON CONFLICT(source, source_id) DO NOTHING
  `).bind(leadId, number, createdAt);
}
