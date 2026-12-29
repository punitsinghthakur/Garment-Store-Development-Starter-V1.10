import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { nav, onFailure, open, quit, setup, shots, target } from './lib.mjs';

const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'garment-dealer-'));
const dir = path.join(shots, 'dealers');
fs.mkdirSync(dir, { recursive: true });
let app, page;
try {
  ({ app, page } = await open(target(undefined, dataRoot)));
  const cdp = await page.context().newCDPSession(page);
  const size = async (width, height) => {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await page.waitForFunction(w => window.innerWidth === w, width);
  };
  const shot = async (name) => { await page.waitForTimeout(350); await page.screenshot({ path: path.join(dir, name + '.png') }); };
  await size(1366, 768);
  await setup(page);
  await nav(page, 'Dealers');
  await page.getByRole('button', { name: 'Add dealer' }).click();
  await page.getByLabel('Dealer name').fill('Sample Textiles');
  await page.getByLabel('Company', { exact: true }).fill('Sample Trading');
  await page.getByLabel('Contact person').fill('Demo Contact');
  await page.getByLabel('Phone', { exact: true }).fill('9000000000');
  await page.getByLabel('Payment terms (days)').fill('30');
  await page.getByLabel('Credit limit (₹), optional').fill('10000');
  await shot('dealer-editor-desktop');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByTestId('dealer-card').filter({ hasText: 'Sample Textiles' }).waitFor();
  await shot('dealer-list-desktop');
  await page.getByLabel('Search dealers by name, contact, phone or GSTIN').fill('not-found');
  await page.getByText('No matching dealers').waitFor();
  await page.getByLabel('Search dealers by name, contact, phone or GSTIN').fill('Sample');
  await page.getByTestId('dealer-card').waitFor();
  await size(390, 844);
  // Wait for the responsive React shell to remove its desktop sidebar, not just CDP viewport metrics.
  await page.locator('aside').waitFor({ state: 'detached' });
  await page.waitForFunction(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth, undefined, { timeout: 5000 }).catch(async error => {
    console.error('Overflow diagnostic', await page.evaluate(() => [...document.querySelectorAll('main *')].filter(el => el.getBoundingClientRect().right > document.documentElement.clientWidth + 1).slice(0, 10).map(el => ({ tag: el.tagName, className: String(el.className), width: el.getBoundingClientRect().width, right: el.getBoundingClientRect().right }))));
    await shot('phone-overflow');
    throw error;
  });
  assert((await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 0);
  await shot('dealer-list-phone-width');
  await page.getByLabel('Search dealers by name, contact, phone or GSTIN').fill('');
  await page.getByRole('button', { name: 'Edit dealer' }).click();
  await page.getByLabel('Dealer name').fill('Updated Textiles');
  await shot('dealer-editor-phone-width');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByTestId('dealer-card').filter({ hasText: 'Updated Textiles' }).waitFor();
  console.log('PASS create, search, edit, mobile width and desktop screenshots');
} catch (error) {
  await onFailure(page, dataRoot, error);
} finally {
  if (app) await quit(app);
  fs.rmSync(dataRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
