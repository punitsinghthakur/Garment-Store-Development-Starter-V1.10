// Upgrade without touching an installed app: the old release's unpacked program makes a shop in a temporary
// folder, then the new one opens the same data. Usage: node tests/e2e/upgrade.mjs <old.exe> <new.exe>
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { api, open, quit, root, setup, target } from './lib.mjs';

const [oldExe, newExe] = process.argv.slice(2).map((p) => path.resolve(p));
const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'garment-upgrade-'));
let app;
try {
  const opened = await open(target(oldExe, dataRoot));
  app = opened.app;
  const { page } = opened;
  await setup(page);
  await api(page, 'POST', '/samples', { requestId: crypto.randomUUID(), name: 'Upgrade survivor', quantity: 7 });
  const from = (await api(page, 'GET', '/status')).body.schemaVersion;
  await quit(app);
  app = null;
  console.log(`PASS old program made a shop with database version ${from}`);
  const r = spawnSync(process.execPath, ['tests/e2e/desktop.mjs', '--exe', newExe, '--data', dataRoot, '--expect', 'Upgrade survivor'], { cwd: root, stdio: 'inherit' });
  assert.equal(r.status, 0);
  assert(fs.readdirSync(path.join(dataRoot, 'data/backups')).some((b) => b.includes('pre-migration') && b.endsWith('.sqlite')));
  console.log('PASS the new program backed the old database up before changing it');
  console.log('UPGRADE ALL PASS');
} finally {
  await app?.close().catch(() => {});
  fs.rmSync(dataRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
