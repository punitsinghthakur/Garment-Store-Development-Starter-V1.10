// Migration 18. Existing receipts retain their original batch and movement IDs.
export const countMigration = `
CREATE TABLE category_rules (
  store_id TEXT NOT NULL REFERENCES stores(id),category_id TEXT NOT NULL REFERENCES catalog_terms(id),
  version INTEGER NOT NULL,minimum INTEGER,critical INTEGER,target INTEGER,
  PRIMARY KEY(store_id,category_id),
  CHECK((minimum IS NULL AND critical IS NULL AND target IS NULL) OR
    (minimum IS NOT NULL AND critical IS NOT NULL AND target IS NOT NULL AND critical>=0 AND critical<minimum AND minimum<=target AND target<=100000))
) STRICT;
CREATE VIEW stock_limits AS
  SELECT s.id AS store_id,v.id AS variant_id,p.category_id AS categoryId,ct.name AS categoryName,
    coalesce(c.version,0) AS categoryVersion,c.minimum AS categoryMinimum,c.critical AS categoryCritical,c.target AS categoryTarget,
    coalesce(r.version,0) AS ruleVersion,coalesce(r.minimum,p.low_stock,c.minimum) AS minimum,
    CASE WHEN r.minimum IS NOT NULL THEN r.critical WHEN p.low_stock IS NULL THEN c.critical END AS critical,
    CASE WHEN r.minimum IS NOT NULL THEN r.target WHEN p.low_stock IS NULL THEN c.target END AS target,
    CASE WHEN r.minimum IS NOT NULL THEN 'variant' WHEN p.low_stock IS NOT NULL THEN 'product'
      WHEN c.minimum IS NOT NULL THEN 'category' ELSE 'unset' END AS ruleSource
  FROM stores s CROSS JOIN variants v JOIN products p ON p.id=v.product_id
  LEFT JOIN catalog_terms ct ON ct.id=p.category_id
  LEFT JOIN category_rules c ON c.store_id=s.id AND c.category_id=p.category_id
  LEFT JOIN stock_rules r ON r.rowid=(SELECT rowid FROM stock_rules WHERE store_id=s.id AND variant_id=v.id ORDER BY version DESC LIMIT 1);
DROP VIEW stock_shortages;
CREATE VIEW stock_shortages AS
  SELECT l.store_id,l.variant_id,coalesce(b.available_quantity,0) AS available,l.minimum,l.critical
  FROM stock_limits l JOIN variants v ON v.id=l.variant_id JOIN products p ON p.id=v.product_id
  LEFT JOIN inventory_balances b ON b.store_id=l.store_id AND b.variant_id=l.variant_id
  WHERE v.active=1 AND p.active=1 AND coalesce(b.available_quantity,0)<l.minimum;
CREATE TRIGGER category_refresh AFTER UPDATE OF category_id ON products WHEN NEW.category_id IS NOT OLD.category_id BEGIN
  UPDATE products SET low_stock=low_stock WHERE id=NEW.id;
END;

CREATE TABLE physical_counts (
  id TEXT PRIMARY KEY,store_id TEXT NOT NULL REFERENCES stores(id),variant_id TEXT NOT NULL REFERENCES variants(id),
  request_id TEXT NOT NULL,request_hash TEXT NOT NULL,sku TEXT NOT NULL,
  expected INTEGER NOT NULL,counted INTEGER NOT NULL CHECK(counted>=0),value_delta INTEGER NOT NULL,
  reason TEXT NOT NULL,actor TEXT NOT NULL,at TEXT NOT NULL,UNIQUE(store_id,request_id)
) STRICT;
CREATE INDEX counts_variant ON physical_counts(store_id,variant_id);
CREATE TRIGGER count_no_update BEFORE UPDATE ON physical_counts BEGIN SELECT RAISE(ABORT,'immutable count'); END;
CREATE TRIGGER count_no_delete BEFORE DELETE ON physical_counts BEGIN SELECT RAISE(ABORT,'immutable count'); END;
CREATE TABLE count_lots (
  count_id TEXT PRIMARY KEY REFERENCES physical_counts(id),available INTEGER NOT NULL CHECK(available>=0)
) STRICT;
CREATE TABLE count_allocations (
  count_id TEXT NOT NULL REFERENCES physical_counts(id),batch_id TEXT REFERENCES purchase_batches(id),
  lot_id TEXT REFERENCES count_lots(count_id),quantity INTEGER NOT NULL CHECK(quantity>0),
  CHECK((batch_id IS NULL)<>(lot_id IS NULL))
) STRICT;
CREATE TRIGGER allocation_no_update BEFORE UPDATE ON count_allocations BEGIN SELECT RAISE(ABORT,'immutable allocation'); END;
CREATE TRIGGER allocation_no_delete BEFORE DELETE ON count_allocations BEGIN SELECT RAISE(ABORT,'immutable allocation'); END;

CREATE TABLE counted_movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,store_id TEXT NOT NULL REFERENCES stores(id),
  variant_id TEXT NOT NULL REFERENCES variants(id),batch_id TEXT REFERENCES purchase_batches(id),
  source_type TEXT NOT NULL,source_id TEXT NOT NULL,bucket TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK(quantity!=0),at TEXT NOT NULL,actor TEXT NOT NULL,
  UNIQUE(source_type,source_id,bucket),CHECK(batch_id IS NOT NULL OR source_type='count')
) STRICT;
INSERT INTO counted_movements SELECT * FROM stock_movements;
DROP TABLE stock_movements;
ALTER TABLE counted_movements RENAME TO stock_movements;
CREATE INDEX movements_variant ON stock_movements(store_id,variant_id,id);
CREATE TRIGGER movement_no_update BEFORE UPDATE ON stock_movements BEGIN SELECT RAISE(ABORT,'stock movement is append-only'); END;
CREATE TRIGGER movement_no_delete BEFORE DELETE ON stock_movements BEGIN SELECT RAISE(ABORT,'stock movement is append-only'); END;
`;
