import { customerMigration, openingMigration } from './customers';
import { heldMigration } from './held-sales';
import { saleMigration } from './sale-migration';
import { bucketMigration } from './bucket-migration';
import { countMigration } from './count-migration';
import { stockAlertMigration } from './stock-alert-migration';
export interface Migration {
  version: number;
  name: string;
  sql: string;
}

/** Append only. A released migration is never edited: its checksum is verified at startup. */
export const migrations: Migration[] = [
  {
    version: 1,
    name: 'init',
    sql: `
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
CREATE TABLE sample_records (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  request_id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity >= 0),
  source TEXT NOT NULL,
  created_at TEXT NOT NULL
) STRICT;
CREATE TABLE paired_devices (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  last_seen_at TEXT,
  revoked_at TEXT
) STRICT;
CREATE TABLE print_jobs (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL UNIQUE,
  sample_id TEXT NOT NULL REFERENCES sample_records(id),
  printer TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued','printing','accepted','failed','unknown')),
  attempts INTEGER NOT NULL DEFAULT 1,
  error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;
CREATE TABLE audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  detail TEXT
) STRICT;`,
  },
  {
    version: 2,
    name: 'print-job-index',
    sql: `CREATE INDEX print_jobs_status ON print_jobs(status, created_at);`,
  },
  {
    version: 3,
    name: 'store-users-access',
    sql: `
CREATE TABLE stores (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  address TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT NOT NULL,
  gst_registered INTEGER NOT NULL CHECK (gst_registered IN (0, 1)),
  gstin TEXT NOT NULL,
  business_type TEXT NOT NULL,
  fy_start_month INTEGER NOT NULL CHECK (fy_start_month BETWEEN 1 AND 12),
  language TEXT NOT NULL,
  invoice_prefix TEXT NOT NULL,
  receipt_printer TEXT NOT NULL,
  logo TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
  timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id),
  username TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner','admin','manager','cashier','accountant','staff')),
  password_hash TEXT NOT NULL,
  pin_hash TEXT,
  recovery_hash TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;
CREATE TABLE role_permissions (
  role TEXT NOT NULL CHECK (role IN ('admin','manager','cashier','accountant','staff')),
  permission TEXT NOT NULL,
  PRIMARY KEY (role, permission)
) STRICT, WITHOUT ROWID;
INSERT INTO role_permissions VALUES
  ('admin','store.manage'), ('admin','users.manage'), ('admin','audit.view'), ('admin','devices.manage'), ('admin','backup.manage'), ('admin','sales.bill'), ('admin','stock.view'), ('admin','stock.manage'), ('admin','purchases.manage'), ('admin','cost.view'), ('admin','reports.view'), ('admin','accounts.manage'),
  ('manager','sales.bill'), ('manager','stock.view'), ('manager','stock.manage'), ('manager','purchases.manage'), ('manager','reports.view'),
  ('cashier','sales.bill'), ('cashier','stock.view'),
  ('accountant','reports.view'), ('accountant','accounts.manage'),
  ('staff','stock.view');
CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  token_hash TEXT NOT NULL UNIQUE,
  channel TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at INTEGER NOT NULL
) STRICT;
CREATE INDEX sessions_user ON sessions(user_id);
CREATE TABLE login_failures (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  locked_until INTEGER NOT NULL
) STRICT;
CREATE TRIGGER audit_logs_no_update BEFORE UPDATE ON audit_logs
BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END;
CREATE TRIGGER audit_logs_no_delete BEFORE DELETE ON audit_logs
BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END;`,
  },
  {
    version: 4,
    name: 'catalog',
    sql: `
INSERT OR IGNORE INTO role_permissions VALUES
  ('admin', 'catalog.manage'), ('admin', 'price.manage'), ('manager', 'catalog.manage'), ('manager', 'price.manage');
CREATE TABLE sequences (name TEXT PRIMARY KEY, value INTEGER NOT NULL) STRICT;
INSERT INTO sequences VALUES ('variant', 0);
CREATE TABLE catalog_terms (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('category','brand','size','color')),
  name TEXT NOT NULL,
  name_key TEXT NOT NULL,
  parent_id TEXT REFERENCES catalog_terms(id),
  sort INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE UNIQUE INDEX catalog_terms_name ON catalog_terms(kind, name_key, coalesce(parent_id, ''));
CREATE TABLE products (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL,
  category_id TEXT REFERENCES catalog_terms(id),
  subcategory_id TEXT REFERENCES catalog_terms(id),
  brand_id TEXT REFERENCES catalog_terms(id),
  gender TEXT NOT NULL,
  fabric TEXT NOT NULL,
  design TEXT NOT NULL,
  season TEXT NOT NULL,
  unit TEXT NOT NULL,
  hsn TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;
CREATE INDEX products_list ON products(active, name_key);
CREATE INDEX products_name ON products(name_key);
CREATE TABLE product_photos (
  product_id TEXT PRIMARY KEY REFERENCES products(id),
  data TEXT NOT NULL
) STRICT;
CREATE TABLE variants (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products(id),
  size_id TEXT REFERENCES catalog_terms(id),
  color_id TEXT REFERENCES catalog_terms(id),
  sku TEXT NOT NULL UNIQUE,
  mrp_paise INTEGER NOT NULL CHECK (mrp_paise > 0),
  price_paise INTEGER NOT NULL CHECK (price_paise > 0 AND price_paise <= mrp_paise),
  floor_paise INTEGER CHECK (floor_paise BETWEEN 0 AND price_paise),
  cost_paise INTEGER CHECK (cost_paise >= 0),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;
CREATE UNIQUE INDEX variants_combination ON variants(product_id, coalesce(size_id, ''), coalesce(color_id, ''));
CREATE TABLE barcodes (
  code TEXT PRIMARY KEY,
  variant_id TEXT NOT NULL REFERENCES variants(id),
  kind TEXT NOT NULL CHECK (kind IN ('internal','manufacturer')),
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX barcodes_variant ON barcodes(variant_id);
CREATE TABLE price_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  variant_id TEXT NOT NULL REFERENCES variants(id),
  at TEXT NOT NULL,
  actor TEXT NOT NULL,
  mrp_paise INTEGER NOT NULL,
  price_paise INTEGER NOT NULL,
  floor_paise INTEGER,
  cost_paise INTEGER,
  reason TEXT NOT NULL
) STRICT;
CREATE INDEX price_history_variant ON price_history(variant_id, id);
CREATE TRIGGER price_history_no_update BEFORE UPDATE ON price_history
BEGIN SELECT RAISE(ABORT, 'price history is append-only'); END;
CREATE TRIGGER price_history_no_delete BEFORE DELETE ON price_history
BEGIN SELECT RAISE(ABORT, 'price history is append-only'); END;`,
  },
  {
    // v0.2.0 kept the old search key when a name was corrected. Scripts with capital letters outside
    // ASCII are left alone, because SQLite cannot lower-case them.
    version: 5,
    name: 'term-search-keys',
    sql: `UPDATE OR IGNORE catalog_terms SET name_key = lower(name)
WHERE name_key <> lower(name) AND name NOT GLOB '*[À-ԯ]*';`,
  },
  {
    version: 6,
    name: 'supplier-master',
    sql: `
CREATE TABLE suppliers (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id),
  request_id TEXT NOT NULL,
  name TEXT NOT NULL,
  company TEXT NOT NULL,
  contact_person TEXT NOT NULL,
  phone TEXT NOT NULL,
  whatsapp TEXT NOT NULL,
  email TEXT NOT NULL,
  address TEXT NOT NULL,
  gst_registered INTEGER NOT NULL CHECK (gst_registered IN (0, 1)),
  gstin TEXT NOT NULL,
  pan TEXT NOT NULL,
  payment_terms_days INTEGER NOT NULL CHECK (payment_terms_days BETWEEN 0 AND 365),
  credit_limit_paise INTEGER CHECK (credit_limit_paise >= 0),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (store_id, request_id)
) STRICT;
CREATE INDEX suppliers_list ON suppliers(store_id, active, name COLLATE NOCASE, id);`,
  },
  {
    version: 7,
    name: 'direct-purchase-stock-journal',
    sql: `
CREATE TABLE purchases (
  id TEXT PRIMARY KEY, store_id TEXT NOT NULL REFERENCES stores(id),
  supplier_id TEXT NOT NULL REFERENCES suppliers(id), supplier_name TEXT NOT NULL,
  request_id TEXT NOT NULL, request_hash TEXT NOT NULL,
  invoice_number TEXT NOT NULL, invoice_key TEXT NOT NULL, invoice_date TEXT NOT NULL,
  received_at TEXT NOT NULL, actor TEXT NOT NULL,
  total_paise INTEGER NOT NULL CHECK(total_paise > 0), quantity INTEGER NOT NULL CHECK(quantity > 0),
  UNIQUE(store_id, request_id), UNIQUE(store_id, supplier_id, invoice_key)
) STRICT;
CREATE INDEX purchases_store_date ON purchases(store_id, received_at DESC, id);
CREATE TABLE purchase_items (
  id TEXT PRIMARY KEY, purchase_id TEXT NOT NULL REFERENCES purchases(id),
  variant_id TEXT NOT NULL REFERENCES variants(id), product_name TEXT NOT NULL, sku TEXT NOT NULL,
  size TEXT NOT NULL, color TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK(quantity > 0), unit_cost_paise INTEGER NOT NULL CHECK(unit_cost_paise > 0),
  total_paise INTEGER NOT NULL CHECK(total_paise = quantity * unit_cost_paise),
  UNIQUE(purchase_id, variant_id)
) STRICT;
CREATE TABLE purchase_batches (
  id TEXT PRIMARY KEY, purchase_item_id TEXT NOT NULL UNIQUE REFERENCES purchase_items(id),
  variant_id TEXT NOT NULL REFERENCES variants(id),
  received_quantity INTEGER NOT NULL CHECK(received_quantity > 0),
  available_quantity INTEGER NOT NULL CHECK(available_quantity >= 0 AND available_quantity <= received_quantity)
) STRICT;
CREATE INDEX purchase_batches_variant ON purchase_batches(variant_id);
CREATE TABLE inventory_balances (
  store_id TEXT NOT NULL REFERENCES stores(id), variant_id TEXT NOT NULL REFERENCES variants(id),
  available_quantity INTEGER NOT NULL CHECK(available_quantity >= 0 AND available_quantity <= 1000000000),
  PRIMARY KEY(store_id, variant_id)
) STRICT, WITHOUT ROWID;
CREATE TABLE stock_movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT, store_id TEXT NOT NULL REFERENCES stores(id),
  variant_id TEXT NOT NULL REFERENCES variants(id), batch_id TEXT NOT NULL REFERENCES purchase_batches(id),
  source_type TEXT NOT NULL, source_id TEXT NOT NULL, bucket TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK(quantity != 0), at TEXT NOT NULL, actor TEXT NOT NULL,
  UNIQUE(source_type, source_id, bucket)
) STRICT;
CREATE INDEX movements_variant ON stock_movements(store_id, variant_id, id);
CREATE TABLE journal_entries (
  id TEXT PRIMARY KEY, store_id TEXT NOT NULL REFERENCES stores(id),
  source_type TEXT NOT NULL, source_id TEXT NOT NULL, at TEXT NOT NULL, actor TEXT NOT NULL,
  UNIQUE(store_id, source_type, source_id)
) STRICT;
CREATE TABLE journal_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT, entry_id TEXT NOT NULL REFERENCES journal_entries(id),
  account TEXT NOT NULL, supplier_id TEXT REFERENCES suppliers(id),
  debit_paise INTEGER NOT NULL CHECK(debit_paise >= 0),
  credit_paise INTEGER NOT NULL CHECK(credit_paise >= 0),
  CHECK((debit_paise > 0 AND credit_paise = 0) OR (credit_paise > 0 AND debit_paise = 0))
) STRICT;
CREATE TRIGGER purchase_no_update BEFORE UPDATE ON purchases BEGIN SELECT RAISE(ABORT, 'purchase is immutable'); END;
CREATE TRIGGER purchase_no_delete BEFORE DELETE ON purchases BEGIN SELECT RAISE(ABORT, 'purchase is immutable'); END;
CREATE TRIGGER purchase_item_no_update BEFORE UPDATE ON purchase_items BEGIN SELECT RAISE(ABORT, 'purchase item is immutable'); END;
CREATE TRIGGER purchase_item_no_delete BEFORE DELETE ON purchase_items BEGIN SELECT RAISE(ABORT, 'purchase item is immutable'); END;
CREATE TRIGGER movement_no_update BEFORE UPDATE ON stock_movements BEGIN SELECT RAISE(ABORT, 'stock movement is append-only'); END;
CREATE TRIGGER movement_no_delete BEFORE DELETE ON stock_movements BEGIN SELECT RAISE(ABORT, 'stock movement is append-only'); END;
CREATE TRIGGER journal_entry_no_update BEFORE UPDATE ON journal_entries BEGIN SELECT RAISE(ABORT, 'journal is append-only'); END;
CREATE TRIGGER journal_entry_no_delete BEFORE DELETE ON journal_entries BEGIN SELECT RAISE(ABORT, 'journal is append-only'); END;
CREATE TRIGGER journal_line_no_update BEFORE UPDATE ON journal_lines BEGIN SELECT RAISE(ABORT, 'journal is append-only'); END;
CREATE TRIGGER journal_line_no_delete BEFORE DELETE ON journal_lines BEGIN SELECT RAISE(ABORT, 'journal is append-only'); END;`,
  },
  {
    // Same spelling and shelf order as tidySize and sizeOrder in the contracts. A spelling whose proper
    // form already exists is left alone, so no variant is merged.
    version: 8,
    name: 'garment-size-order',
    sql: `UPDATE OR IGNORE catalog_terms SET name = 'XXL', name_key = 'xxl' WHERE kind = 'size' AND name_key = '2xl';
UPDATE OR IGNORE catalog_terms SET name = 'XXXL', name_key = 'xxxl' WHERE kind = 'size' AND name_key = '3xl';
UPDATE catalog_terms SET name = upper(name) WHERE kind = 'size' AND name_key IN ('xxs','xs','s','m','l','xl','xxl','xxxl','4xl','5xl','6xl');
UPDATE catalog_terms SET sort = CASE
  WHEN name_key IN ('xxs','xs','s','m','l','xl','xxl','xxxl','4xl','5xl','6xl') THEN
    CASE name_key WHEN 'xxs' THEN 0 WHEN 'xs' THEN 1 WHEN 's' THEN 2 WHEN 'm' THEN 3 WHEN 'l' THEN 4 WHEN 'xl' THEN 5
      WHEN 'xxl' THEN 6 WHEN 'xxxl' THEN 7 WHEN '4xl' THEN 8 WHEN '5xl' THEN 9 ELSE 10 END
  WHEN name_key = 'free size' THEN 11
  WHEN name NOT GLOB '*[^0-9]*' AND name <> '' THEN 100 + min(CAST(name AS INTEGER), 899)
  WHEN name GLOB '[0-9]*' THEN 1000 + min(CAST(name AS INTEGER), 899)
  ELSE 5000 END WHERE kind = 'size';`,
  },
  {
    version: 9,
    name: 'product-gst-low-stock',
    sql: `ALTER TABLE products ADD COLUMN gst_rate INTEGER CHECK (gst_rate BETWEEN 0 AND 100);
ALTER TABLE products ADD COLUMN low_stock INTEGER CHECK (low_stock > 0);
CREATE INDEX purchase_items_variant ON purchase_items(variant_id);`,
  },
  {
    version: 10,
    name: 'purchase-orders',
    sql: `CREATE TABLE purchase_orders (
  number INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
  store_id TEXT NOT NULL REFERENCES stores(id), supplier_id TEXT NOT NULL REFERENCES suppliers(id),
  supplier_name TEXT NOT NULL, due_date TEXT NOT NULL, request_id TEXT NOT NULL, request_hash TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'draft' CHECK(state IN ('draft','sent','confirmed','cancelled')),
  UNIQUE(store_id,request_id)
);
CREATE TABLE order_items (
  order_id TEXT NOT NULL REFERENCES purchase_orders(id), variant_id TEXT NOT NULL REFERENCES variants(id),
  product_name TEXT NOT NULL, sku TEXT NOT NULL, size TEXT NOT NULL, color TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK(quantity>0), unit_cost_paise INTEGER NOT NULL CHECK(unit_cost_paise>0),
  PRIMARY KEY(order_id,variant_id)
);
ALTER TABLE purchases ADD COLUMN order_id TEXT REFERENCES purchase_orders(id);
CREATE INDEX purchases_order ON purchases(order_id);`,
  },
  {
    version: 11,
    name: 'invoice-components-and-dealer-payments',
    sql: `ALTER TABLE purchase_items ADD COLUMN bonus INTEGER NOT NULL DEFAULT 0 CHECK(bonus>=0);
ALTER TABLE purchase_items ADD COLUMN discount INTEGER NOT NULL DEFAULT 0 CHECK(discount>=0 AND discount<=total_paise);
ALTER TABLE purchase_items ADD COLUMN freight INTEGER NOT NULL DEFAULT 0 CHECK(freight>=0);
ALTER TABLE purchase_items ADD COLUMN cgst INTEGER NOT NULL DEFAULT 0 CHECK(cgst>=0);
ALTER TABLE purchase_items ADD COLUMN sgst INTEGER NOT NULL DEFAULT 0 CHECK(sgst>=0);
ALTER TABLE purchase_items ADD COLUMN igst INTEGER NOT NULL DEFAULT 0 CHECK(igst>=0);
ALTER TABLE purchase_items ADD COLUMN hsn TEXT NOT NULL DEFAULT '';
CREATE TABLE supplier_payments (
  id TEXT PRIMARY KEY, store_id TEXT NOT NULL REFERENCES stores(id),
  purchase_id TEXT NOT NULL REFERENCES purchases(id),
  request_id TEXT NOT NULL, request_hash TEXT NOT NULL,
  mode TEXT NOT NULL CHECK(mode IN ('cash','bank','upi')), reference TEXT NOT NULL,
  UNIQUE(store_id,request_id)
) STRICT;
CREATE INDEX payments_invoice ON supplier_payments(purchase_id);
CREATE INDEX supplier_statement ON journal_lines(supplier_id,account,id);
CREATE TRIGGER payment_no_update BEFORE UPDATE ON supplier_payments BEGIN SELECT RAISE(ABORT,'immutable payment'); END;
CREATE TRIGGER payment_no_delete BEFORE DELETE ON supplier_payments BEGIN SELECT RAISE(ABORT,'immutable payment'); END;`,
  },
  {
    version: 12,
    name: 'supplier-invoice-photo-and-rejections',
    sql: `CREATE TABLE purchase_photos (
  purchase_id TEXT PRIMARY KEY REFERENCES purchases(id),
  mime TEXT NOT NULL CHECK(mime='image/jpeg'),
  content BLOB NOT NULL CHECK(length(content) BETWEEN 1 AND 1125000),
  sha256 TEXT NOT NULL CHECK(length(sha256)=64),
  created_at TEXT NOT NULL, actor TEXT NOT NULL
) STRICT;
CREATE TRIGGER purchase_photo_no_update BEFORE UPDATE ON purchase_photos BEGIN SELECT RAISE(ABORT,'immutable invoice photo'); END;
CREATE TRIGGER purchase_photo_no_delete BEFORE DELETE ON purchase_photos BEGIN SELECT RAISE(ABORT,'immutable invoice photo'); END;
CREATE TABLE purchase_rejections (
  item_id TEXT PRIMARY KEY REFERENCES purchase_items(id),
  quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 100000),
  reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 240)
) STRICT;
CREATE TRIGGER rejection_no_update BEFORE UPDATE ON purchase_rejections BEGIN SELECT RAISE(ABORT,'immutable rejection'); END;
CREATE TRIGGER rejection_no_delete BEFORE DELETE ON purchase_rejections BEGIN SELECT RAISE(ABORT,'immutable rejection'); END;`,
  },
  {
    version: 13,
    name: 'rejected-deliveries',
    sql: `CREATE TABLE rejected_deliveries (
  id TEXT PRIMARY KEY, store_id TEXT NOT NULL REFERENCES stores(id),
  supplier_id TEXT NOT NULL REFERENCES suppliers(id), supplier_name TEXT NOT NULL,
  request_id TEXT NOT NULL, request_hash TEXT NOT NULL,
  invoice_number TEXT NOT NULL, invoice_key TEXT NOT NULL, invoice_date TEXT NOT NULL,
  received_at TEXT NOT NULL, actor TEXT NOT NULL, order_id TEXT REFERENCES purchase_orders(id),
  photo BLOB CHECK(length(photo) BETWEEN 1 AND 1125000), sha256 TEXT,
  CHECK((photo IS NULL AND sha256 IS NULL) OR (photo IS NOT NULL AND sha256 IS NOT NULL AND length(sha256)=64)),
  UNIQUE(store_id,request_id), UNIQUE(store_id,supplier_id,invoice_key)
) STRICT;
CREATE TABLE rejected_variants (
  id TEXT PRIMARY KEY, purchase_id TEXT REFERENCES purchases(id), rejected_id TEXT REFERENCES rejected_deliveries(id),
  variant_id TEXT NOT NULL REFERENCES variants(id), product_name TEXT NOT NULL, sku TEXT NOT NULL,
  size TEXT NOT NULL, color TEXT NOT NULL, hsn TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 100000),
  reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 240),
  CHECK((purchase_id IS NULL) != (rejected_id IS NULL)),
  UNIQUE(purchase_id,variant_id), UNIQUE(rejected_id,variant_id)
) STRICT;
CREATE VIEW delivery_history AS
  SELECT id,store_id,supplier_id,supplier_name,request_id,request_hash,invoice_number,invoice_key,invoice_date,
    received_at,order_id,total_paise,quantity FROM purchases
  UNION ALL
  SELECT id,store_id,supplier_id,supplier_name,request_id,request_hash,invoice_number,invoice_key,invoice_date,
    received_at,order_id,0,0 FROM rejected_deliveries;
CREATE TRIGGER rejected_delivery_no_update BEFORE UPDATE ON rejected_deliveries BEGIN SELECT RAISE(ABORT,'immutable rejection'); END;
CREATE TRIGGER rejected_delivery_no_delete BEFORE DELETE ON rejected_deliveries BEGIN SELECT RAISE(ABORT,'immutable rejection'); END;
CREATE TRIGGER rejected_variant_no_update BEFORE UPDATE ON rejected_variants BEGIN SELECT RAISE(ABORT,'immutable rejection'); END;
CREATE TRIGGER rejected_variant_no_delete BEFORE DELETE ON rejected_variants BEGIN SELECT RAISE(ABORT,'immutable rejection'); END;`,
  },
  {
    version: 14,
    name: 'receive-before-invoice',
    sql: `ALTER TABLE purchases ADD COLUMN invoice_later INTEGER NOT NULL DEFAULT 0 CHECK(invoice_later IN (0,1));
CREATE TABLE linked_invoices (
  purchase_id TEXT PRIMARY KEY REFERENCES purchases(id),
  store_id TEXT NOT NULL REFERENCES stores(id), supplier_id TEXT NOT NULL REFERENCES suppliers(id),
  request_id TEXT NOT NULL, request_hash TEXT NOT NULL, invoice_number TEXT NOT NULL, invoice_key TEXT NOT NULL,
  invoice_date TEXT NOT NULL, total_paise INTEGER NOT NULL CHECK(total_paise>0), at TEXT NOT NULL, actor TEXT NOT NULL,
  UNIQUE(store_id,request_id), UNIQUE(store_id,supplier_id,invoice_key)
) STRICT;
CREATE TABLE linked_invoice_items (
  item_id TEXT PRIMARY KEY REFERENCES purchase_items(id),
  purchase_id TEXT NOT NULL REFERENCES linked_invoices(purchase_id),
  unit_cost_paise INTEGER NOT NULL CHECK(unit_cost_paise>0),
  discount INTEGER NOT NULL CHECK(discount>=0), freight INTEGER NOT NULL CHECK(freight>=0),
  cgst INTEGER NOT NULL CHECK(cgst>=0), sgst INTEGER NOT NULL CHECK(sgst>=0), igst INTEGER NOT NULL CHECK(igst>=0)
) STRICT;
CREATE TRIGGER linked_invoice_no_update BEFORE UPDATE ON linked_invoices BEGIN SELECT RAISE(ABORT,'immutable invoice'); END;
CREATE TRIGGER linked_invoice_no_delete BEFORE DELETE ON linked_invoices BEGIN SELECT RAISE(ABORT,'immutable invoice'); END;
CREATE TRIGGER linked_item_no_update BEFORE UPDATE ON linked_invoice_items BEGIN SELECT RAISE(ABORT,'immutable invoice line'); END;
CREATE TRIGGER linked_item_no_delete BEFORE DELETE ON linked_invoice_items BEGIN SELECT RAISE(ABORT,'immutable invoice line'); END;
CREATE VIEW purchase_history AS
  SELECT d.id,d.store_id,d.supplier_id,d.supplier_name,d.received_at,d.order_id,d.quantity,
    coalesce(f.invoice_number,d.invoice_number) AS invoice_number,coalesce(f.invoice_date,d.invoice_date) AS invoice_date,
    coalesce(f.total_paise,d.total_paise) AS total_paise,
    CASE WHEN p.invoice_later=1 THEN d.invoice_number END AS delivery_ref,
    CASE WHEN p.invoice_later=1 THEN d.invoice_date END AS delivery_date,
    CASE WHEN p.invoice_later=1 THEN d.total_paise END AS estimate_paise,
    CASE WHEN p.invoice_later=1 AND f.purchase_id IS NULL THEN 1 ELSE 0 END AS awaiting_invoice
  FROM delivery_history d LEFT JOIN purchases p ON p.id=d.id LEFT JOIN linked_invoices f ON f.purchase_id=d.id;
CREATE VIEW valued_purchase_items AS
  SELECT i.rowid AS sequence,i.id,i.purchase_id,i.variant_id,i.product_name,i.sku,i.size,i.color,i.quantity,i.bonus,i.hsn,
    coalesce(f.unit_cost_paise,i.unit_cost_paise) AS unit_cost_paise,
    coalesce(f.unit_cost_paise,i.unit_cost_paise)*i.quantity AS total_paise,
    coalesce(f.discount,i.discount) AS discount,coalesce(f.freight,i.freight) AS freight,
    coalesce(f.cgst,i.cgst) AS cgst,coalesce(f.sgst,i.sgst) AS sgst,coalesce(f.igst,i.igst) AS igst
  FROM purchase_items i LEFT JOIN linked_invoice_items f ON f.item_id=i.id;`,
  },
  {
    version: 15,
    name: 'variant-stock-rules',
    sql: `CREATE TABLE stock_rules (
  store_id TEXT NOT NULL REFERENCES stores(id), variant_id TEXT NOT NULL REFERENCES variants(id),
  version INTEGER NOT NULL CHECK(version>0), minimum INTEGER, critical INTEGER, target INTEGER,
  actor TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY(store_id,variant_id,version),
  CHECK ((minimum IS NULL AND critical IS NULL AND target IS NULL) OR
    (minimum IS NOT NULL AND critical IS NOT NULL AND target IS NOT NULL AND
     critical>=0 AND critical<minimum AND minimum<=target AND target<=100000))
) STRICT;
CREATE TRIGGER stock_rules_no_update BEFORE UPDATE ON stock_rules BEGIN SELECT RAISE(ABORT,'immutable rule'); END;
CREATE TRIGGER stock_rules_no_delete BEFORE DELETE ON stock_rules BEGIN SELECT RAISE(ABORT,'immutable rule'); END;`,
  },
  { version: 16, name: 'stock-alerts', sql: stockAlertMigration },
  {
    version:17, name:'stock-reminder-controls',
    sql:`ALTER TABLE stores ADD COLUMN reminder_time TEXT NOT NULL DEFAULT '09:00';
ALTER TABLE stores ADD COLUMN reminder_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE stock_alerts ADD COLUMN snooze_until TEXT;
ALTER TABLE stock_alerts ADD COLUMN snooze_version INTEGER NOT NULL DEFAULT 0;
CREATE INDEX reorder_variant ON order_items(variant_id,order_id);`,
  },
  { version:18, name:'category-rules-and-physical-counts', sql:countMigration },
  { version:19, name:'onsite-stock-buckets', sql:bucketMigration },
  { version:20, name:'walk-in-sales', sql:saleMigration },
  { version:21,name:'invoice-print-jobs',sql:`
CREATE TABLE invoice_jobs (
  id TEXT PRIMARY KEY,request_id TEXT NOT NULL UNIQUE,
  sample_id TEXT REFERENCES sample_records(id),printer TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('queued','printing','accepted','failed','unknown')),
  attempts INTEGER NOT NULL DEFAULT 1,error TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,
  sale_id TEXT REFERENCES sales(id),paper TEXT CHECK(paper IN ('A4','80mm','58mm')),is_copy INTEGER NOT NULL DEFAULT 0,
  CHECK((sample_id IS NOT NULL AND sale_id IS NULL AND paper IS NULL)
    OR (sample_id IS NULL AND sale_id IS NOT NULL AND paper IS NOT NULL))
) STRICT;
INSERT INTO invoice_jobs SELECT *,NULL,NULL,0 FROM print_jobs;
DROP TABLE print_jobs;
ALTER TABLE invoice_jobs RENAME TO print_jobs;
CREATE INDEX print_jobs_status ON print_jobs(status,created_at);
CREATE INDEX print_jobs_sale ON print_jobs(sale_id);
CREATE INDEX sales_history ON sales(store_id,at DESC,id DESC);
CREATE INDEX sales_actor_history ON sales(store_id,actor,at DESC,id DESC);` },
  { version:22, name:'held-bills', sql:heldMigration },
  { version:23, name:'customers-and-credit', sql:customerMigration },
  { version:24, name:'customer-opening-balances', sql:openingMigration },
];
