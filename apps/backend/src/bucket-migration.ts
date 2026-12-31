// Migration 19 retains all old movement IDs. Each transfer records two opposite legs.
export const bucketMigration = `
CREATE TABLE stock_transfers (
  id TEXT PRIMARY KEY,store_id TEXT NOT NULL REFERENCES stores(id),variant_id TEXT NOT NULL REFERENCES variants(id),
  request_id TEXT NOT NULL,request_hash TEXT NOT NULL,actor TEXT NOT NULL,at TEXT NOT NULL,reason TEXT NOT NULL,
  from_bucket TEXT NOT NULL,to_bucket TEXT NOT NULL,quantity INTEGER NOT NULL CHECK(quantity>0),
  cost_paise INTEGER NOT NULL CHECK(cost_paise>=0),provisional INTEGER NOT NULL,
  UNIQUE(store_id,request_id),CHECK(from_bucket<>to_bucket)
) STRICT;
CREATE TABLE bucket_movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,store_id TEXT NOT NULL REFERENCES stores(id),
  variant_id TEXT NOT NULL REFERENCES variants(id),batch_id TEXT REFERENCES purchase_batches(id),
  source_type TEXT NOT NULL,source_id TEXT NOT NULL,bucket TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK(quantity!=0),at TEXT NOT NULL,actor TEXT NOT NULL,
  UNIQUE(source_type,source_id,bucket),CHECK(batch_id IS NOT NULL OR source_type IN ('count','transfer'))
) STRICT;
INSERT INTO bucket_movements SELECT * FROM stock_movements;
DROP TABLE stock_movements;
ALTER TABLE bucket_movements RENAME TO stock_movements;
CREATE INDEX movements_variant ON stock_movements(store_id,variant_id,id);
CREATE TRIGGER movement_no_update BEFORE UPDATE ON stock_movements BEGIN SELECT RAISE(ABORT,'stock movement is append-only'); END;
CREATE TRIGGER movement_no_delete BEFORE DELETE ON stock_movements BEGIN SELECT RAISE(ABORT,'stock movement is append-only'); END;
CREATE TABLE transfer_allocations (
  transfer_id TEXT NOT NULL REFERENCES stock_transfers(id),origin_id INTEGER NOT NULL REFERENCES stock_movements(id),
  quantity INTEGER NOT NULL CHECK(quantity>0),PRIMARY KEY(transfer_id,origin_id)
) STRICT;
CREATE TRIGGER transfer_no_update BEFORE UPDATE ON stock_transfers BEGIN SELECT RAISE(ABORT,'immutable transfer'); END;
CREATE TRIGGER transfer_no_delete BEFORE DELETE ON stock_transfers BEGIN SELECT RAISE(ABORT,'immutable transfer'); END;
CREATE TRIGGER transfer_alloc_no_update BEFORE UPDATE ON transfer_allocations BEGIN SELECT RAISE(ABORT,'immutable allocation'); END;
CREATE TRIGGER transfer_alloc_no_delete BEFORE DELETE ON transfer_allocations BEGIN SELECT RAISE(ABORT,'immutable allocation'); END;
CREATE VIEW stock_states AS
  SELECT store_id,variant_id,
    sum(CASE WHEN bucket='reserved' THEN quantity ELSE 0 END) AS reserved,
    sum(CASE WHEN bucket='quarantine' THEN quantity ELSE 0 END) AS quarantine,
    sum(CASE WHEN bucket='damaged' THEN quantity ELSE 0 END) AS damaged,
    sum(quantity) AS onsite,max(id) AS last_id,max(at) AS lastMovement
  FROM stock_movements GROUP BY store_id,variant_id;
`;
