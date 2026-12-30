import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';
import { migrations } from '../../apps/backend/src/migrations';
import { SampleService } from '../../apps/backend/src/services';
import { Store } from '../../apps/backend/src/store';
import { onCleanup, tempDir } from '../helpers';

async function open(dir: string, m = migrations) {
  const store = await Store.open(dir, m);
  onCleanup(() => store.close());
  return store;
}
const add = (store: Store, name: string) =>
  new SampleService(store).create({ requestId: `request-${name}`, name, quantity: 1 }, 'test');
const latest = migrations.at(-1)!.version;
const names = (store: Store) => new SampleService(store).list().map((s) => s.name).sort();

test('record survives closing and reopening', async () => {
  const dir = tempDir();
  const first = await open(dir);
  add(first, 'नीली शर्ट');
  first.close();
  expect(names(await open(dir))).toEqual(['नीली शर्ट']);
});

test('a second process cannot open the live database', async () => {
  const store = await open(tempDir());
  add(store, 'a');
  const other = new Database(store.dbFile, { timeout: 50 });
  onCleanup(() => other.close());
  expect(() => other.prepare('SELECT * FROM sample_records').all()).toThrow(/locked/);
});

test('upgrade takes a backup first and keeps data', async () => {
  const dir = tempDir();
  const old = await open(dir, migrations.slice(0, 1));
  add(old, 'old');
  old.close();
  const store = await open(dir);
  expect(store.schemaVersion).toBe(latest);
  expect(names(store)).toEqual(['old']);
  expect(store.listBackups()).toMatchObject([{ reason: 'pre-migration', schemaVersion: 1, sampleCount: 1 }]);
});

test('failed migration leaves the old version usable', async () => {
  const dir = tempDir();
  const old = await open(dir);
  add(old, 'kept');
  old.close();
  const broken = [
    ...migrations,
    { version: latest + 1, name: 'broken', sql: 'DELETE FROM sample_records; ALTER TABLE missing ADD COLUMN x TEXT;' },
  ];
  await expect(open(dir, broken)).rejects.toThrow(/missing/);
  const again = await open(dir);
  expect(again.schemaVersion).toBe(latest);
  expect(names(again)).toEqual(['kept']);
});

test('refuses a newer schema and an edited migration', async () => {
  const dir = tempDir();
  (await open(dir)).close();
  await expect(open(dir, migrations.slice(0, 1))).rejects.toThrow(/newer/);
  const edited = migrations.map((m) => (m.version === 1 ? { ...m, sql: `${m.sql} ` } : m));
  await expect(open(dir, edited)).rejects.toThrow(/does not match/);
});

test('restore brings back old data and keeps a copy of the replaced data', async () => {
  const store = await open(tempDir());
  add(store, 'before');
  const backup = await store.backup('manual');
  add(store, 'after');
  await store.restore(backup.name);
  expect(names(store)).toEqual(['before']);
  const safety = store.listBackups().find((b) => b.reason === 'pre-restore')!;
  await store.restore(safety.name);
  expect(names(store)).toEqual(['after', 'before']);
});

test('older-schema backup is migrated on restore', async () => {
  const dir = tempDir();
  const old = await open(dir, migrations.slice(0, 1));
  add(old, 'v1');
  const backup = await old.backup('manual');
  old.close();
  const store = await open(dir);
  await store.restore(backup.name);
  expect(store.schemaVersion).toBe(latest);
  expect(names(store)).toEqual(['v1']);
});

test('damaged backup or path outside the folder changes nothing', async () => {
  const store = await open(tempDir());
  add(store, 'live');
  const backup = await store.backup('manual');
  fs.appendFileSync(path.join(store.backupDir, backup.name), 'x');
  await expect(store.restore(backup.name)).rejects.toThrow(/checksum/);
  await expect(store.restore('../store.sqlite')).rejects.toThrow(/Invalid/);
  expect(names(store)).toEqual(['live']);
  expect(store.maintenance).toBe(false);
});

test('a restore that fails after the swap rolls back', async () => {
  const dir = tempDir();
  const store = await open(dir);
  add(store, 'live');
  const backup = await store.backup('manual');
  const file = path.join(store.backupDir, backup.name);
  const db = new Database(file);
  db.exec(`UPDATE schema_migrations SET checksum = 'tampered'`);
  db.close();
  const { createHash } = await import('node:crypto');
  const manifest = JSON.parse(fs.readFileSync(`${file}.json`, 'utf8'));
  manifest.sha256 = createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  fs.writeFileSync(`${file}.json`, JSON.stringify(manifest));
  add(store, 'later');
  await expect(store.restore(backup.name)).rejects.toThrow(/does not match/);
  expect(names(store)).toEqual(['later', 'live']);
});

test('power loss in the middle of the swap is recovered at next start', async () => {
  const dir = tempDir();
  const store = await open(dir);
  add(store, 'safe');
  store.close();
  fs.renameSync(store.dbFile, `${store.dbFile}.previous`);
  expect(names(await open(dir))).toEqual(['safe']);
});

test('migration 5 repairs search keys of names corrected in v0.2.0', async () => {
  const dir = tempDir();
  const old = await open(dir, migrations.slice(0, 4));
  const put = old.db.prepare('INSERT INTO catalog_terms (id, kind, name, name_key) VALUES (?, ?, ?, ?)');
  put.run('a', 'brand', 'Shirts', 'shrits');
  put.run('b', 'brand', 'शर्ट', 'शरट');
  put.run('c', 'brand', 'École', 'école');
  put.run('d', 'size', 'XL', 'xxl');
  put.run('e', 'size', 'xl', 'xl');
  old.close();
  const store = await open(dir);
  expect(store.db.prepare('SELECT name_key FROM catalog_terms ORDER BY id').pluck().all()).toEqual(['shirts', 'शर्ट', 'école', 'xxl', 'xl']);
});

test('migration 8 puts old sizes in shelf order and merges nothing', async () => {
  const dir = tempDir();
  const old = await open(dir, migrations.slice(0, 7));
  const put = old.db.prepare("INSERT INTO catalog_terms (id, kind, name, name_key, sort) VALUES (?, 'size', ?, lower(?), ?)");
  ['XL', '34', '2XL', '3XL', 'xxxl', '2-3Y', 's', 'Free Size', '1'].forEach((name, i) => put.run(String(i), name, name, i));
  old.close();
  const store = await open(dir);
  expect(store.db.prepare('SELECT name FROM catalog_terms ORDER BY sort, name').pluck().all())
    .toEqual(['S', 'XL', 'XXL', 'XXXL', 'Free Size', '1', '34', '2-3Y', '3XL']);
});
