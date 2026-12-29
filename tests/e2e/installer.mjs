// Real install → use → upgrade with migration → use → uninstall, for the current Windows user.
// Upgrades from the previous real release, whose installer must be in artifacts/ (see FROM).
// Refuses to run if the app or its data folder already exists, so it never touches a real shop.
import { _electron } from 'playwright';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../..');
const version = JSON.parse(fs.readFileSync(path.join(root, 'apps/desktop/package.json'))).version;
const FROM = '0.0.1';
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
  app = await _electron.launch({ executablePath: found.exe, env, timeout: 60_000 });
  const page = await app.firstWindow();
  await page.getByTestId('link').filter({ hasText: /लाइव|Live/ }).waitFor({ timeout: 60_000 });
  const old = await page.evaluate(async () => {
    await fetch('/api/v1/samples', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ requestId: crypto.randomUUID(), name: 'Upgrade survivor', quantity: 7 }),
    });
    return (await fetch('/api/v1/status')).json();
  });
  assert.equal(old.schemaVersion, 2);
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
