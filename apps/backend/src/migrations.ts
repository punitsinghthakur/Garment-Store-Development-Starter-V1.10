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
];
