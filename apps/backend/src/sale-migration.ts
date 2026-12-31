// Preserve movement IDs and allocation references while extending the batch constraint.
export const saleMigration = `
DROP VIEW stock_states;
CREATE TEMP TABLE saved_allocations AS SELECT * FROM transfer_allocations;
DROP TABLE transfer_allocations;
CREATE TABLE sale_movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,store_id TEXT NOT NULL REFERENCES stores(id),
  variant_id TEXT NOT NULL REFERENCES variants(id),batch_id TEXT REFERENCES purchase_batches(id),
  source_type TEXT NOT NULL,source_id TEXT NOT NULL,bucket TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK(quantity!=0),at TEXT NOT NULL,actor TEXT NOT NULL,
  UNIQUE(source_type,source_id,bucket),CHECK(batch_id IS NOT NULL OR source_type IN ('count','transfer','sale'))
) STRICT;
INSERT INTO sale_movements SELECT * FROM stock_movements;
DROP TABLE stock_movements;
ALTER TABLE sale_movements RENAME TO stock_movements;
CREATE INDEX movements_variant ON stock_movements(store_id,variant_id,id);
CREATE TRIGGER movement_no_update BEFORE UPDATE ON stock_movements BEGIN SELECT RAISE(ABORT,'stock movement is append-only'); END;
CREATE TRIGGER movement_no_delete BEFORE DELETE ON stock_movements BEGIN SELECT RAISE(ABORT,'stock movement is append-only'); END;
CREATE TABLE transfer_allocations (
  transfer_id TEXT NOT NULL REFERENCES stock_transfers(id),origin_id INTEGER NOT NULL REFERENCES stock_movements(id),
  quantity INTEGER NOT NULL CHECK(quantity>0),PRIMARY KEY(transfer_id,origin_id)
) STRICT;
INSERT INTO transfer_allocations SELECT * FROM saved_allocations;
DROP TABLE saved_allocations;
CREATE TRIGGER transfer_alloc_no_update BEFORE UPDATE ON transfer_allocations BEGIN SELECT RAISE(ABORT,'immutable allocation'); END;
CREATE TRIGGER transfer_alloc_no_delete BEFORE DELETE ON transfer_allocations BEGIN SELECT RAISE(ABORT,'immutable allocation'); END;
CREATE VIEW stock_states AS
  SELECT store_id,variant_id,
    sum(CASE WHEN bucket='reserved' THEN quantity ELSE 0 END) AS reserved,
    sum(CASE WHEN bucket='quarantine' THEN quantity ELSE 0 END) AS quarantine,
    sum(CASE WHEN bucket='damaged' THEN quantity ELSE 0 END) AS damaged,
    sum(quantity) AS onsite,max(id) AS last_id,max(at) AS lastMovement
  FROM stock_movements GROUP BY store_id,variant_id;

CREATE TABLE sales (
  id TEXT PRIMARY KEY,store_id TEXT NOT NULL REFERENCES stores(id),request_id TEXT NOT NULL,
  request_hash TEXT NOT NULL,actor TEXT NOT NULL,channel TEXT NOT NULL,at TEXT NOT NULL,
  invoice_number TEXT NOT NULL,total INTEGER NOT NULL CHECK(total>0),receipt TEXT NOT NULL,
  UNIQUE(store_id,request_id),UNIQUE(store_id,invoice_number)
) STRICT;
CREATE TABLE sale_lines (
  id TEXT PRIMARY KEY,sale_id TEXT NOT NULL REFERENCES sales(id),position INTEGER NOT NULL,
  variant_id TEXT NOT NULL REFERENCES variants(id),quantity INTEGER NOT NULL CHECK(quantity>0),
  total INTEGER NOT NULL CHECK(total>0),cost INTEGER NOT NULL CHECK(cost>=0),UNIQUE(sale_id,position)
) STRICT;
CREATE INDEX sale_variant ON sale_lines(variant_id);
CREATE TABLE sale_allocations (
  line_id TEXT NOT NULL REFERENCES sale_lines(id),origin_id INTEGER NOT NULL REFERENCES stock_movements(id),
  quantity INTEGER NOT NULL CHECK(quantity>0),PRIMARY KEY(line_id,origin_id)
) STRICT;
CREATE TABLE sale_payments (
  sale_id TEXT NOT NULL REFERENCES sales(id),mode TEXT NOT NULL CHECK(mode IN ('cash','upi','card')),
  amount INTEGER NOT NULL CHECK(amount>0),PRIMARY KEY(sale_id,mode)
) STRICT;
CREATE TABLE sale_outbox (
  sale_id TEXT PRIMARY KEY REFERENCES sales(id),created_at TEXT NOT NULL,processed_at TEXT
) STRICT;
`+['sales','sale_lines','sale_allocations','sale_payments'].map(table=>`
CREATE TRIGGER ${table}_no_update BEFORE UPDATE ON ${table} BEGIN SELECT RAISE(ABORT,'immutable sale'); END;
CREATE TRIGGER ${table}_no_delete BEFORE DELETE ON ${table} BEGIN SELECT RAISE(ABORT,'immutable sale'); END;
`).join('');
