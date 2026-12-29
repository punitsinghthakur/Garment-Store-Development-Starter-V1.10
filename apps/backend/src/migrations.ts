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
];
