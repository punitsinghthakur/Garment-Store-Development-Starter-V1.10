// Real install → use → upgrade with migration → use → uninstall, for the current Windows user.
// Upgrades from the previous real release, whose installer must be in artifacts/ (see FROM).
// Refuses to run if the app or its data folder already exists, so it never touches a real shop.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { api, nav, open, quit, signIn, setup as setUpShop } from './lib.mjs';

const root = path.resolve(import.meta.dirname, '../..');
const version = JSON.parse(fs.readFileSync(path.join(root, 'apps/desktop/package.json'))).version;
const FROM = '0.1.0';
const setup = (v) => path.join(root, 'artifacts', `v${v}`, `GarmentStorePOC-Setup-${v}-x64.exe`);
const dataRoot = path.join(process.env.LOCALAPPDATA, 'GarmentStorePOC');
const seconds = (t) => `${((performance.now() - t) / 1000).toFixed(1)} s`;

function installed() {
  const script =
    "Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' | Where-Object { $_.DisplayName -like 'Garment Store POC*' } | Select-Object DisplayVersion,QuietUninstallString | ConvertTo-Json -Compress";
  const out = execFileSync('powershell', ['-NoProfile', '-Command', script], { encoding: 'utf8' }).trim();
  return out ? JSON.parse(out) : null;
}
function install(v) {
  const t = performance.now();
  assert.equal(spawnSync(setup(v), ['/S']).status, 0);
  const entry = installed();
  assert.equal(entry?.DisplayVersion, v);
  const uninstaller = /"([^"]+)"/.exec(entry.QuietUninstallString)[1];
  const exe = path.join(path.dirname(uninstaller), 'Garment Store POC.exe');
  assert(fs.existsSync(exe));
  console.log(`PASS silent install ${v} without admin rights — ${seconds(t)}, ${path.dirname(exe)}`);
  return { exe, uninstaller };
}

assert.equal(installed(), null, 'Garment Store POC is already installed; not touching it');
assert(!fs.existsSync(dataRoot), `${dataRoot} already exists; not touching it`);
let app;
let found;
try {
  found = install(FROM);
  const env = { ...process.env, GARMENT_NO_DIALOG: '1', PATH: 'C:\\Windows\\System32;C:\\Windows' };
  const opened = await open({ executablePath: found.exe, env });
  app = opened.app;
  await setUpShop(opened.page);
  const saved = await api(opened.page, 'POST', '/samples', { requestId: crypto.randomUUID(), name: 'Upgrade survivor', quantity: 7 });
  assert(saved.status < 300);
  const old = (await api(opened.page, 'GET', '/status')).body;
  assert.equal(old.schemaVersion, 3);
  assert.equal(old.dataDir, path.join(dataRoot, 'data'));
  const closed = app.waitForEvent('close');
  await app.evaluate(({ app }) => app.quit()).catch(() => {});
  await closed;
  app = null;
  console.log('PASS old version runs with no Node on PATH and stores data outside the install folder');

  found = install(version);
  const desktop = path.join(process.env.USERPROFILE, 'Desktop');
  const links = [desktop, path.join(process.env.OneDrive ?? desktop, 'Desktop')].map((d) => path.join(d, 'Garment Store POC.lnk'));
  assert(links.some((l) => fs.existsSync(l)), 'desktop shortcut missing');
  console.log('PASS desktop shortcut');
  const r = spawnSync(process.execPath, ['tests/e2e/desktop.mjs', '--exe', found.exe, '--data', dataRoot, '--expect', 'Upgrade survivor'], { cwd: root, stdio: 'inherit' });
  assert.equal(r.status, 0);
  const backups = fs.readdirSync(path.join(dataRoot, 'data/backups'));
  assert(backups.some((b) => b.includes('pre-migration') && b.endsWith('.sqlite')));
  console.log('PASS upgrade migrated the database and backed it up first');

  // T31 is confined to the disposable installation guarded above.
  const archive = path.join(path.dirname(found.exe), 'resources', 'app.asar');
  const database = path.join(dataRoot, 'data', 'store.sqlite');
  const hash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  const expected = hash(archive), before = hash(database);
  fs.writeFileSync(archive, 'Synthetic damaged application archive');
  found = install(version);
  assert.equal(hash(archive), expected);
  assert.equal(hash(database), before);
  assert(links.some(l => fs.existsSync(l)));
  const repaired = await open({ executablePath: found.exe, env });
  app = repaired.app;
  await signIn(repaired.page);
  await nav(repaired.page, 'Technical test');
  await repaired.page.getByTestId('sample').filter({hasText:'Upgrade survivor'}).waitFor();
  await quit(app);
  app = null;
  console.log('PASS T31 same-version installer restores the app, shortcut, login and saved record');

  assert.equal(spawnSync(found.uninstaller, ['/S', `_?=${path.dirname(found.uninstaller)}`]).status, 0);
  assert(!fs.existsSync(found.exe));
  assert.equal(installed(), null);
  assert(fs.existsSync(path.join(dataRoot, 'data/store.sqlite')));
  console.log('PASS uninstall removes the app and keeps the data');
  console.log('INSTALLER ALL PASS');
} finally {
  await app?.close().catch(() => {});
  if (installed() && found) spawnSync(found.uninstaller, ['/S', `_?=${path.dirname(found.uninstaller)}`]);
  // Everything below was created by this run: both were checked to be absent at the start.
  fs.rmSync(dataRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  if (found) fs.rmSync(path.dirname(found.exe), { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
