// Drives the real desktop app. Usage: node tests/e2e/desktop.mjs [--exe installed.exe] [--data dir] [--lan] [--expect name]
// Without --exe it runs apps/desktop/dist with the development Electron.
import { MultiFormatReader, BinaryBitmap, HybridBinarizer, RGBLuminanceSource } from '@zxing/library';
import { Bonjour } from 'bonjour-service';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { api, arg, nav, onFailure, open, owner, quit, settingsTab, setup, shots, signIn, target as makeTarget } from './lib.mjs';

const dataRoot = arg('data') ?? fs.mkdtempSync(path.join(os.tmpdir(), 'garment-e2e-'));
const target = makeTarget(arg('exe'), dataRoot);
const { env } = target;

const passed = [];
const ok = (name, detail = '') => {
  passed.push(name);
  console.log(`PASS ${name}${detail && ` — ${detail}`}`);
};
const external = [];

async function launch() {
  const opened = await open(target);
  opened.page.on('request', (r) => !/^(app|data|blob):/.test(r.url()) && external.push(r.url()));
  return opened;
}
const live = () => page.getByTestId('link').filter({ hasText: 'Live' }).waitFor({ timeout: 30_000 });

let { app, page, ms } = await launch();
try {
  ok('app starts its own server and shows its first screen', `${ms} ms`);
  // An upgraded shop is already set up.
  await (arg('expect') ? signIn(page) : setup(page));
  await live();
  ok(arg('expect') ? 'owner signs in with the old password' : 'setup signs the owner in');
  await nav(page, 'Technical test');
  if (arg('expect')) {
    await page.getByTestId('sample').filter({ hasText: arg('expect') }).waitFor();
    ok('data from the earlier version is still there', arg('expect'));
  }

  const isolated = await page.evaluate(() => typeof window.require === 'undefined' && typeof window.process === 'undefined');
  assert(isolated);
  ok('page has no Node access');

  await page.getByLabel('Name').fill('नीली शर्ट L');
  await page.getByLabel('Quantity').fill('5');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const row = page.getByTestId('sample').filter({ hasText: 'नीली शर्ट L' }).first();
  await row.waitFor();
  const code = (await row.locator('small').textContent()).trim();
  ok('record saved', code);

  await page.getByLabel('Scanner or typed code').fill(code);
  await page.keyboard.press('Enter');
  await page.getByTestId('scan-result').filter({ hasText: code }).waitFor();
  ok('keyboard scanner lookup finds the record');

  // Make printing fail for real: a file sits where the receipts folder must be.
  const receipts = path.join(dataRoot, 'receipts');
  const kept = `${receipts}.kept`;
  if (fs.existsSync(receipts)) fs.renameSync(receipts, kept);
  fs.writeFileSync(receipts, '');
  const count = (await api(page, 'GET', '/samples')).body.length;
  await row.getByRole('button', { name: 'Print' }).click();
  const failed = page.locator('[data-testid=job][data-status=failed]').first();
  await failed.waitFor();
  fs.rmSync(receipts);
  if (fs.existsSync(kept)) fs.renameSync(kept, receipts);
  const failedId=(await api(page,'GET','/print-jobs')).body[0].id;
  await failed.getByRole('button').click();
  await page.locator('[data-testid=job]').first().and(page.locator('[data-status=accepted]')).waitFor();
  assert.equal((await api(page, 'GET', '/samples')).body.length, count);
  const job = (await api(page, 'GET', '/print-jobs')).body[0];
  assert.equal(job.id,failedId);
  assert.equal(job.status,'accepted');
  assert.equal(job.attempts, 2);
  const pdf = path.join(receipts, `${job.id}-2.pdf`);
  assert.equal(fs.readFileSync(pdf).subarray(0, 5).toString(), '%PDF-');
  fs.copyFileSync(pdf, path.join(shots, 'receipt.pdf'));
  ok('print fails, retry makes a PDF receipt, no second record');

  await settingsTab(page, 'Backups');
  // An upgraded shop already lists the backup made before the migration: wait for the new one.
  const older = (await api(page, 'GET', '/backups')).body.length;
  await page.getByRole('button', { name: 'Restore' }).nth(older - 1).waitFor({ state: older ? 'visible' : 'detached' });
  await page.getByRole('button', { name: 'Back up now' }).click();
  await page.getByRole('button', { name: 'Restore' }).nth(older).waitFor();
  const [backup] = (await api(page, 'GET', '/backups')).body;
  await api(page, 'POST', '/samples', { requestId: crypto.randomUUID(), name: 'After backup', quantity: 1 });
  await nav(page, 'Technical test');
  await page.getByTestId('sample').filter({ hasText: 'After backup' }).waitFor();
  await api(page, 'POST', '/samples', { requestId: crypto.randomUUID(), name: 'Changed elsewhere', quantity: 1 });
  await page.getByTestId('sample').filter({ hasText: 'Changed elsewhere' }).waitFor();
  await settingsTab(page, 'Backups');
  ok('screen refreshes by itself after a change elsewhere');
  await page.getByRole('button', { name: 'Restore' }).first().click();
  await page.getByRole('dialog').getByLabel('Current password').fill(owner.password);
  await page.getByRole('dialog').getByRole('button', { name: 'Restore' }).click();
  await page.getByRole('button', { name: 'Sign in' }).waitFor();
  await signIn(page);
  await nav(page, 'Technical test');
  await row.waitFor();
  assert.equal(await page.getByTestId('sample').filter({ hasText: 'After backup' }).count(), 0);
  assert.equal((await api(page, 'GET', '/samples')).body.length, backup.sampleCount);
  ok('restore through the UI asks for the password and ends all sessions');

  const price = { sku: '', barcode: '', mrpPaise: 99900, pricePaise: 79900, floorPaise: null };
  const product = { name: 'Shirt', category: '', subcategory: '', brand: '', gender: '', fabric: '', design: '', season: '', unit: 'pcs', hsn: '' };
  const made = await api(page, 'POST', '/products', { requestId: crypto.randomUUID(), product, variants: [{ size: 'L', color: 'Blue', ...price }] });
  const [variant] = made.body.variants;
  assert.equal((await api(page, 'GET', `/barcodes/${variant.barcodes[0].code}`)).body.variantId, variant.id);
  ok('product saves and its shop barcode finds the variant');

  const times = [];
  for (let i = 0; i < 50; i++) {
    const t = performance.now();
    assert.equal((await api(page, 'GET', `/samples/by-code/${code}`)).status, 200);
    times.push(performance.now() - t);
  }
  times.sort((a, b) => a - b);
  const writes = [];
  for (let i = 0; i < 20; i++) {
    const t = performance.now();
    await api(page, 'POST', '/samples', { requestId: crypto.randomUUID(), name: `Timing ${i}`, quantity: 1 });
    writes.push(performance.now() - t);
  }
  writes.sort((a, b) => a - b);
  const mem = await app.evaluate(({ app }) => app.getAppMetrics().reduce((s, m) => s + m.memory.workingSetSize, 0));
  console.log(`MEASURED start ${ms} ms; lookup median ${times[25].toFixed(1)} p95 ${times[47].toFixed(1)} ms; save median ${writes[10].toFixed(1)} max ${writes[19].toFixed(1)} ms; working set ${Math.round(mem / 1024)} MB (${os.cpus()[0].model}, ${Math.round(os.totalmem() / 2 ** 30)} GB)`);

  const second = spawnSync(target.executablePath, target.args, { env, timeout: 30_000 });
  assert.equal(second.status, 0);
  ok('second copy exits instead of opening the database');

  const serverPid = await app.evaluate(({ app }) => app.getAppMetrics().find((m) => m.type === 'Utility' && m.name === 'Garment Store Server')?.pid);
  assert(serverPid, 'server process not found');
  process.kill(serverPid);
  await page.getByTestId('link').filter({ hasText: 'Disconnected' }).waitFor({ timeout: 10_000 }).catch(() => {});
  await live();
  await row.waitFor();
  ok('server process killed: app restarts it, data and sign-in intact');

  if (process.argv.includes('--lan')) await lan();
  await page.screenshot({ path: path.join(shots, 'desktop-en.png'), fullPage: true });
  await page.getByRole('button', { name: 'हिंदी' }).click();
  await page.screenshot({ path: path.join(shots, 'desktop-hi.png'), fullPage: true });

  await quit(app);
  ({ app, page } = await launch());
  await signIn(page);
  await nav(page, 'Technical test');
  await page.getByTestId('sample').filter({ hasText: 'नीली शर्ट L' }).first().waitFor();
  ok('data survives closing and reopening');
  assert.deepEqual(external, []);
  ok('no request left the app');
  console.log(`ALL PASS (${passed.length})`);
} catch (e) {
  await onFailure(page, dataRoot, e);
} finally {
  await quit(app).catch(() => {});
  if (!arg('data')) fs.rmSync(dataRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

/** Plays the phone: reads the QR from the screen, then talks to the PC's real LAN address. */
async function lan() {
  await settingsTab(page, 'Devices');
  await page.getByLabel('Allow phones on this network').click();
  await page.getByRole('button', { name: 'Connect device' }).click();
  const image = page.getByTestId('pairing-qr');
  await image.waitFor();
  const px = await image.evaluate((img) => {
    const c = document.createElement('canvas');
    c.width = img.naturalWidth; c.height = img.naturalHeight;
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    return { w: c.width, h: c.height, d: [...g.getImageData(0, 0, c.width, c.height).data].filter((_, i) => i % 4 === 0) };
  });
  const reader = new MultiFormatReader();
  reader.setHints(new Map());
  const text = reader
    .decode(new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(Uint8ClampedArray.from(px.d), px.w, px.h))))
    .getText();
  const qr = JSON.parse(text);
  ok('pairing QR on screen is readable', `${qr.hosts.join()}:${qr.port}`);

  const bonjour = new Bonjour();
  const found = await new Promise((resolve) => {
    const b = bonjour.find({ type: 'garmentstore' }, (s) => s.txt?.id === qr.serverId && resolve(s));
    setTimeout(() => { b.stop(); resolve(null); }, 8000);
  });
  bonjour.destroy();
  assert(found, 'mDNS service not found');
  assert.equal(found.port, qr.port);
  ok('mDNS discovery finds this server');

  let session = '';
  const call = (method, route, body, token) =>
    new Promise((resolve, reject) => {
      const req = https.request({
        host: qr.hosts[0], port: qr.port, method, path: `/api/v1${route}`, agent: false, rejectUnauthorized: false,
        headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}`, 'x-session': session }) },
      }, (res) => { let s = ''; res.on('data', (d) => (s += d)).on('end', () => resolve({ status: res.statusCode, body: JSON.parse(s) })); });
      req.on('error', reject);
      req.on('socket', (s) => s.once('secureConnect', () => {
        const pin = s.getPeerCertificate().fingerprint256.replaceAll(':', '').toLowerCase();
        if (pin !== qr.fingerprint) return req.destroy(new Error('PIN_MISMATCH'));
        req.end(body && JSON.stringify(body));
      }));
    });
  const ticket = (await call('POST', '/pairing/request', { nonce: qr.nonce, deviceName: 'Simulated phone' })).body;
  await page.getByRole('button', { name: 'Approve' }).click();
  let answer;
  do {
    await new Promise((r) => setTimeout(r, 300));
    answer = (await call('POST', '/pairing/redeem', ticket)).body;
  } while (answer.state === 'pending');
  assert.equal(answer.state, 'approved');
  assert.equal((await call('GET', '/samples', undefined, answer.token)).status, 401);
  session = (await call('POST', '/auth/login', { username: owner.username, password: owner.password }, answer.token)).body.token;
  const saved = await call('POST', '/samples', { requestId: crypto.randomUUID(), name: 'From phone', quantity: 2 }, answer.token);
  await nav(page, 'Technical test');
  await page.getByTestId('sample').filter({ hasText: 'From phone' }).waitFor();
  ok('paired client signs in, saves over pinned HTTPS and the desktop shows it');
  const printers = (await call('GET', '/printers', undefined, answer.token)).body;
  const job = (await call('POST', '/print-jobs', { requestId: crypto.randomUUID(), sampleId: saved.body.id, printer: printers[0] }, answer.token)).body;
  let state;
  do {
    await new Promise((r) => setTimeout(r, 300));
    state = (await call('GET', `/print-jobs/${job.id}`, undefined, answer.token)).body.status;
  } while (state === 'printing' || state === 'queued');
  assert.equal(state, 'accepted');
  ok('print relayed from the paired client to the desktop');
  await settingsTab(page, 'Devices');
  await page.getByRole('button', { name: 'Remove access' }).first().click();
  await page.getByText('access removed').first().waitFor();
  assert.equal((await call('GET', '/samples', undefined, answer.token)).status, 401);
  ok('removed device is refused');
  await page.getByLabel('Allow phones on this network').click();
  await page.getByRole('button', { name: 'Connect device' }).waitFor({ state: 'detached' });
  await assert.rejects(call('GET', '/health'));
  ok('turning LAN off closes the port');
}
