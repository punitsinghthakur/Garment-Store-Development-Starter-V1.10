import Database from 'better-sqlite3';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { BackupInfo } from '@garment/contracts';
import { migrations as shipped, type Migration } from './migrations';

const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
const BACKUP_NAME = /^[0-9A-Za-z-]+\.sqlite$/;

/** Owns the single SQLite connection, its migrations and its backups. */
export class Store {
  db!: Database.Database;
  readonly bootId = randomUUID();
  revision = 0;
  /** While true the API answers 503 so nothing is written between safety backup and swap. */
  maintenance = false;
  readonly dbFile: string;
  readonly backupDir: string;

  private constructor(
    readonly dataDir: string,
    private readonly migrations: Migration[],
  ) {
    this.dbFile = path.join(dataDir, 'store.sqlite');
    this.backupDir = path.join(dataDir, 'backups');
  }

  static async open(dataDir: string, migrations = shipped): Promise<Store> {
    fs.mkdirSync(path.join(dataDir, 'backups'), { recursive: true });
    const store = new Store(dataDir, migrations);
    store.recoverInterruptedSwap();
    store.connect();
    try {
      await store.migrate();
    } catch (error) {
      store.close();
      throw error;
    }
    return store;
  }

  private connect() {
    const db = new Database(this.dbFile, { timeout: 2000 });
    try {
      // Exclusive: a second server process fails to open instead of sharing the file.
      db.pragma('locking_mode = EXCLUSIVE');
      db.pragma('journal_mode = WAL');
      db.pragma('synchronous = FULL');
      db.pragma('foreign_keys = ON');
      const check = db.pragma('quick_check', { simple: true });
      if (check !== 'ok') throw new Error(`Database integrity check failed: ${String(check)}`);
      db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY, name TEXT NOT NULL, checksum TEXT NOT NULL, applied_at TEXT NOT NULL) STRICT`);
    } catch (error) {
      db.close();
      throw error;
    }
    this.db = db;
  }

  get schemaVersion(): number {
    return this.db
      .prepare('SELECT coalesce(max(version), 0) FROM schema_migrations')
      .pluck()
      .get() as number;
  }

  private async migrate() {
    const current = this.schemaVersion;
    const latest = this.migrations.at(-1)?.version ?? 0;
    if (current > latest) {
      throw new Error(`Database schema ${current} is newer than this application (${latest}).`);
    }
    const applied = this.db.prepare('SELECT version, checksum FROM schema_migrations').all() as {
      version: number;
      checksum: string;
    }[];
    for (const row of applied) {
      const known = this.migrations.find((m) => m.version === row.version);
      if (!known || sha256(known.sql) !== row.checksum) {
        throw new Error(`Migration ${row.version} does not match the applied one.`);
      }
    }
    const pending = this.migrations.filter((m) => m.version > current);
    if (pending.length === 0) return;
    if (current > 0) await this.backup('pre-migration');
    // One transaction for the whole upgrade: any failure leaves the old schema and data intact.
    this.db.transaction(() => {
      for (const m of pending) {
        this.db.exec(m.sql);
        this.db
          .prepare('INSERT INTO schema_migrations VALUES (?, ?, ?, ?)')
          .run(m.version, m.name, sha256(m.sql), new Date().toISOString());
      }
    })();
  }

  setting(key: string): string | undefined {
    return this.db.prepare('SELECT value FROM settings WHERE key = ?').pluck().get(key) as
      | string
      | undefined;
  }
  setSetting(key: string, value: string) {
    this.db
      .prepare('INSERT INTO settings VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, value);
  }
  audit(actor: string, action: string, detail?: string) {
    this.db
      .prepare('INSERT INTO audit_logs (at, actor, action, detail) VALUES (?, ?, ?, ?)')
      .run(new Date().toISOString(), actor, action, detail ?? null);
  }
  /** Tells polling clients that something changed. */
  bump() {
    this.revision++;
  }

  async backup(reason: string): Promise<BackupInfo> {
    const createdAt = new Date().toISOString();
    const stamp = createdAt.replace(/[:.]/g, '-');
    const name = `${stamp}-${reason}-${randomUUID().slice(0, 4)}.sqlite`;
    const target = path.join(this.backupDir, name);
    const partial = `${target}.partial`;
    try {
      await this.db.backup(partial);
      const { schemaVersion, sampleCount } = inspect(partial);
      const info: BackupInfo = {
        name,
        createdAt,
        reason,
        schemaVersion,
        sampleCount,
        sha256: sha256(fs.readFileSync(partial)),
      };
      fs.writeFileSync(`${target}.json`, JSON.stringify(info, null, 2));
      fs.renameSync(partial, target);
      return info;
    } catch (error) {
      fs.rmSync(partial, { force: true });
      fs.rmSync(`${target}.json`, { force: true });
      throw error;
    }
  }

  listBackups(): BackupInfo[] {
    return fs
      .readdirSync(this.backupDir)
      .filter((f) => BACKUP_NAME.test(f) && fs.existsSync(path.join(this.backupDir, `${f}.json`)))
      .map((f) => this.manifest(f))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  private manifest(name: string): BackupInfo {
    return JSON.parse(
      fs.readFileSync(path.join(this.backupDir, `${name}.json`), 'utf8'),
    ) as BackupInfo;
  }

  /** Verify a staged copy, back up current data, swap, and roll back if the result will not open. */
  async restore(name: string, actor = 'desktop'): Promise<void> {
    if (!BACKUP_NAME.test(name)) throw new Error('Invalid backup name');
    const source = path.join(this.backupDir, name);
    const staged = `${this.dbFile}.staged`;
    const previous = `${this.dbFile}.previous`;
    this.maintenance = true;
    try {
      fs.copyFileSync(source, staged);
      if (sha256(fs.readFileSync(staged)) !== this.manifest(name).sha256) {
        throw new Error('Backup checksum mismatch; nothing was changed.');
      }
      const { schemaVersion } = inspect(staged);
      if (schemaVersion > (this.migrations.at(-1)?.version ?? 0)) {
        throw new Error('Backup was made by a newer application; nothing was changed.');
      }
      await this.backup('pre-restore');
      this.close();
      fs.renameSync(this.dbFile, previous);
      try {
        fs.renameSync(staged, this.dbFile);
        this.connect();
        await this.migrate();
        // Device credentials from an old backup must not come back to life.
        this.db
          .prepare('UPDATE paired_devices SET revoked_at = ? WHERE revoked_at IS NULL')
          .run(new Date().toISOString());
        this.db.prepare('DELETE FROM sessions').run();
        this.audit(actor, 'backup.restore', name);
      } catch (error) {
        this.close();
        fs.rmSync(this.dbFile, { force: true });
        fs.renameSync(previous, this.dbFile);
        this.connect();
        throw error;
      }
      fs.rmSync(previous, { force: true });
      this.bump();
    } finally {
      fs.rmSync(staged, { force: true });
      this.maintenance = false;
    }
  }

  /** Power loss between the two renames leaves only `.previous`; put it back. */
  private recoverInterruptedSwap() {
    const previous = `${this.dbFile}.previous`;
    if (!fs.existsSync(previous)) return;
    if (fs.existsSync(this.dbFile)) fs.rmSync(previous);
    else fs.renameSync(previous, this.dbFile);
  }

  close() {
    if (this.db?.open) this.db.close();
  }
}

function inspect(file: string): { schemaVersion: number; sampleCount: number } {
  const db = new Database(file, { fileMustExist: true });
  try {
    if (db.pragma('integrity_check', { simple: true }) !== 'ok') {
      throw new Error('Backup failed its integrity check.');
    }
    db.pragma('journal_mode = DELETE'); // one self-contained file, no -wal companion
    return {
      schemaVersion: db.prepare('SELECT max(version) FROM schema_migrations').pluck().get() as number,
      sampleCount: db.prepare('SELECT count(*) FROM sample_records').pluck().get() as number,
    };
  } finally {
    db.close();
  }
}
