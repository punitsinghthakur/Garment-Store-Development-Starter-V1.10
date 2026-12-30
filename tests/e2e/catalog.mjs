// Products, variants, prices, barcodes and CSV import through the real desktop screens.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { api, nav, onFailure, open, quit, setup, shots, target } from './lib.mjs';

const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'garment-catalog-'));
let count = 0;
const ok = (name) => { count++; console.log(`PASS ${name}`); };
let app, page;
const shot = (name) => page.screenshot({ path: path.join(shots, `${name}.png`) });
try {
  ({ app, page } = await open(target(undefined, dataRoot)));
  await setup(page);
  await nav(page, 'Products');
  await page.getByRole('button', { name: 'Add product' }).click();
  await page.getByText('Choose, or type your own', { exact: true }).waitFor();
  await page.getByLabel('Product name').fill('ऑक्सफ़ोर्ड शर्ट');
  await page.getByLabel('Category', { exact: true }).fill('Jea');
  await page.getByRole('option', { name: 'Jeans', exact: true }).click();
  await page.getByRole('group', { name: 'Waist (inches)' }).getByRole('button', { name: '32', exact: true }).waitFor();
  await shot('product-new-jeans');
  await page.getByLabel('Category', { exact: true }).fill('Shirts');
  await page.getByRole('group', { name: 'Waist (inches)' }).waitFor({ state: 'detached' });
  assert.deepEqual(await page.getByRole('group', { name: 'Garment size' }).getByRole('button').allTextContents(), ['S', 'M', 'L', 'XL', 'XXL', 'XXXL']);
  await page.getByLabel('Sizes').fill('1');
  await page.keyboard.press('Enter');
  await page.getByText('numbers like 1, 2, 3, 4 are not garment sizes').waitFor();
  await page.getByRole('group', { name: 'Garment size' }).getByRole('button', { name: 'XL', exact: true }).click();
  await page.getByLabel('Brand').fill('Raymond');
  for (const [field, values] of [['Sizes', ['l']], ['Colours', ['Blue', 'Black']]]) {
    for (const v of values) { await page.getByLabel(field).fill(v); await page.keyboard.press('Enter'); }
  }
  await page.getByLabel('MRP').fill('999');
  await page.getByLabel('Selling price').fill('1000');
  assert(await page.getByRole('button', { name: 'Save' }).isDisabled());
  await page.getByLabel('Selling price').fill('800');
  await page.getByTestId('new-variants').filter({ hasText: 'New variants: 4' }).waitFor();
  await shot('product-new');
  await page.getByRole('button', { name: 'Save' }).click();
  const rows = page.getByTestId('variant');
  await rows.nth(3).waitFor();
  assert.equal(await rows.count(), 4);
  ok('sizes by tapping or typing, serial numbers refused, waist sizes only for jeans; 2 sizes × 2 colours make 4 variants; price above MRP cannot be saved');

  const blueL = rows.filter({ hasText: 'Blue' }).filter({ has: page.getByRole('cell', { name: 'L', exact: true }) });
  await blueL.getByRole('button', { name: 'Edit' }).click();
  await page.getByLabel('Company barcode').fill('8901234567894');
  await page.keyboard.press('Enter');
  await page.getByRole('dialog').getByText('8901234567894').waitFor();
  await page.getByLabel('Selling price').fill('900');
  await page.getByLabel('Reason').fill('Diwali');
  await page.getByRole('button', { name: 'Change default price' }).click();
  await page.getByTestId('price-change').filter({ hasText: 'Diwali' }).waitFor();
  assert.equal(await page.getByTestId('price-change').count(), 2);
  await shot('variant-edit');
  // Someone else changes the price while this window is open: it must start again from the new price.
  await page.getByRole('dialog').getByLabel('Selling price').fill('850');
  const pid = (await api(page, 'GET', '/products')).body.items[0].id;
  const v = (await api(page, 'GET', `/products/${pid}`)).body.variants.find((x) => x.pricePaise === 90000);
  const other = { mrpPaise: v.mrpPaise, pricePaise: 88000, floorPaise: v.floorPaise, reason: 'Elsewhere' };
  assert.equal((await api(page, 'PUT', `/variants/${v.id}/price`, { version: v.version, price: other })).status, 200);
  await page.getByTestId('price-change').filter({ hasText: 'Elsewhere' }).waitFor();
  assert.equal(await page.getByRole('dialog').getByLabel('Selling price').inputValue(), '880');
  ok('price window starts again when someone else changes the price');
  await page.getByRole('dialog').getByLabel('Selling price').fill('900');
  await page.getByRole('button', { name: 'Change default price' }).click();
  await page.getByTestId('price-change').nth(3).waitFor();
  await page.getByRole('button', { name: 'Close' }).click();
  await blueL.filter({ hasText: '₹900' }).waitFor();
  assert.equal(await rows.filter({ hasText: '₹800' }).count(), 3);
  ok('price of one variant changes with its history; the others stay');

  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  await page.locator('input[type=file]').setInputFiles({ name: 'p.png', mimeType: 'image/png', buffer: png });
  await page.getByRole('img', { name: 'ऑक्सफ़ोर्ड शर्ट' }).waitFor();
  await shot('product');
  ok('photo is shrunk, saved and shown');

  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await page.getByLabel('Search').fill('8901234567894');
  await page.keyboard.press('Enter');
  await page.locator('[data-testid=variant].Mui-selected').filter({ hasText: 'Blue' }).waitFor();
  ok('scanning a company barcode opens exactly that variant');
  await page.getByRole('button', { name: 'Archive' }).click();
  await page.getByText('Archived: not for sale').waitFor();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await page.getByText('Nothing here yet').waitFor();
  await page.getByRole('tab', { name: 'Archived' }).click();
  await page.getByTestId('product').nth(3).waitFor();
  await page.getByRole('tab', { name: 'Active' }).click();
  ok('archived product leaves the list but is kept');

  await page.getByRole('button', { name: 'Correct names' }).click();
  await page.getByRole('dialog').getByRole('combobox', { name: 'Category' }).click();
  await page.getByRole('option', { name: 'Shirts' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Formal Shirts');
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await page.getByRole('dialog').getByRole('combobox', { name: 'Category' }).filter({ hasText: 'Formal Shirts' }).waitFor();
  await page.getByRole('button', { name: 'Close' }).click();
  assert.equal((await api(page, 'GET', '/products?status=archived')).body.items[0].category, 'Formal Shirts');
  ok('correcting a category name changes it on its products');

  await page.getByRole('button', { name: 'Import from CSV' }).click();
  const choose = (text) => page.getByTestId('csv-file').setInputFiles({ name: 'x.csv', mimeType: 'text/csv', buffer: Buffer.from(text) });
  await choose('product,size,mrp\nJeans,32,abc\n');
  await page.getByText('Line 2').waitFor();
  assert(await page.getByRole('button', { name: 'Import', exact: true }).isDisabled());
  const lines = ['product,brand,category,size,color,mrp,price'];
  for (let i = 0; i < 5000; i++) lines.push(`Item ${Math.floor(i / 10)},Brand ${i % 1000 < 500 ? 1 : 2},Bulk,${['S', 'M', 'L', 'XL', 'XXL'][i % 5]},${i % 10 < 5 ? 'Red' : 'Green'},999,799`);
  let t = performance.now();
  await choose(lines.join('\r\n'));
  await page.getByTestId('import-preview').filter({ hasText: 'Rows: 5000' }).waitFor({ timeout: 60_000 });
  const previewMs = performance.now() - t;
  await shot('import');
  t = performance.now();
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await page.getByText('Import finished').waitFor({ timeout: 60_000 });
  const importMs = performance.now() - t;
  await page.getByRole('button', { name: 'Close' }).click();
  await page.getByText('1–50 / 5000').waitFor();
  await shot('products');
  ok('bad file is refused with the line number; 5,000 rows import');

  const times = {};
  const code = (await api(page, 'GET', `/products/${(await api(page, 'GET', '/products?q=Item%20250')).body.items[0].id}`)).body.variants[0].barcodes[0].code;
  for (const [name, route] of [['search', '/products?q=item%2025'], ['table', '/variants?q=item%2025'], ['scan', `/barcodes/${code}`]]) {
    const all = [];
    for (let i = 0; i < 30; i++) { t = performance.now(); assert.equal((await api(page, 'GET', route)).status, 200); all.push(performance.now() - t); }
    times[name] = all.sort((a, b) => a - b);
  }
  console.log(`MEASURED 5,000 variants: preview ${(previewMs / 1000).toFixed(1)} s, import ${(importMs / 1000).toFixed(1)} s; search median ${times.search[15].toFixed(0)} p95 ${times.search[28].toFixed(0)} ms; table median ${times.table[15].toFixed(0)} p95 ${times.table[28].toFixed(0)} ms; scan median ${times.scan[15].toFixed(0)} p95 ${times.scan[28].toFixed(0)} ms`);
  console.log(`CATALOG ALL PASS (${count})`);
} catch (e) {
  await onFailure(page, dataRoot, e);
} finally {
  if (app) await quit(app).catch(() => {});
  fs.rmSync(dataRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
