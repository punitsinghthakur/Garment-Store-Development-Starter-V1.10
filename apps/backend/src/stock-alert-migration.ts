// Migration 16. Keep this SQL stable after release.
const now = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const openAlerts = (where:string) => `
  INSERT INTO stock_alerts(store_id,variant_id,opened_at,opening_quantity,opening_minimum)
  SELECT store_id,variant_id,${now},available,minimum FROM stock_shortages
  WHERE ${where}
  ON CONFLICT(store_id,variant_id) WHERE closed_at IS NULL DO NOTHING;`;

// Run in the same SQLite statement as the business change, including CSV imports.
function monitor(name:string,event:string,scope:string) {
  return `CREATE TRIGGER monitor_${name} AFTER ${event} BEGIN
    UPDATE stock_alerts SET closed_at=${now}
    WHERE closed_at IS NULL AND ${scope} AND NOT EXISTS (
      SELECT 1 FROM stock_shortages s WHERE s.store_id=stock_alerts.store_id AND s.variant_id=stock_alerts.variant_id
    );
    ${openAlerts(scope)}
  END;`;
}
const one = 'variant_id=NEW.variant_id AND store_id=NEW.store_id';
export const stockAlertMigration = `
CREATE TABLE stock_alerts (
  id INTEGER PRIMARY KEY, store_id TEXT NOT NULL REFERENCES stores(id), variant_id TEXT NOT NULL REFERENCES variants(id),
  opened_at TEXT NOT NULL, opening_quantity INTEGER NOT NULL, opening_minimum INTEGER NOT NULL, closed_at TEXT
) STRICT;
CREATE UNIQUE INDEX active_shortage ON stock_alerts(store_id,variant_id) WHERE closed_at IS NULL;
CREATE INDEX stock_alert_history ON stock_alerts(store_id,id);
CREATE INDEX alert_by_variant ON stock_alerts(variant_id) WHERE closed_at IS NULL;
CREATE TABLE stock_daily (
  store_id TEXT NOT NULL REFERENCES stores(id), local_day TEXT NOT NULL, created_at TEXT NOT NULL,
  PRIMARY KEY(store_id,local_day)
) STRICT;
CREATE TABLE stock_reminders (
  store_id TEXT NOT NULL, local_day TEXT NOT NULL, alert_id INTEGER NOT NULL REFERENCES stock_alerts(id),
  PRIMARY KEY(store_id,local_day,alert_id), FOREIGN KEY(store_id,local_day) REFERENCES stock_daily(store_id,local_day)
) STRICT;
CREATE VIEW stock_shortages AS
  SELECT s.id AS store_id,v.id AS variant_id,coalesce(b.available_quantity,0) AS available,
    coalesce(r.minimum,p.low_stock) AS minimum, r.critical
  FROM stores s CROSS JOIN variants v JOIN products p ON p.id=v.product_id
  LEFT JOIN inventory_balances b ON b.store_id=s.id AND b.variant_id=v.id
  LEFT JOIN stock_rules r ON r.rowid=(SELECT rowid FROM stock_rules WHERE store_id=s.id AND variant_id=v.id ORDER BY version DESC LIMIT 1)
  WHERE v.active=1 AND p.active=1 AND coalesce(b.available_quantity,0)<coalesce(r.minimum,p.low_stock);
${openAlerts('1')}
${monitor('new_balance','INSERT ON inventory_balances',one)}
${monitor('balance','UPDATE OF available_quantity ON inventory_balances',one)}
${monitor('rule','INSERT ON stock_rules',one)}
${monitor('variant','UPDATE OF active ON variants','variant_id=NEW.id')}
${monitor('new_variant','INSERT ON variants','variant_id=NEW.id')}
${monitor('product','UPDATE OF low_stock,active ON products','variant_id IN (SELECT id FROM variants WHERE product_id=NEW.id)')}
`;
