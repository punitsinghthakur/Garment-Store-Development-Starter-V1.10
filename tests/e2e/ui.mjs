// The design system in the real app: theme, languages, widths, keyboard, honest dashboard. Saves the screenshots.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { api, arg, nav, onFailure, open, owner, quit, root, settingsTab, setup, shots, signIn, signOut, target } from './lib.mjs';

const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'garment-ui-'));
const dir = path.join(shots, 'ui');
fs.mkdirSync(dir, { recursive: true });
// Two halves that can run side by side: --part look, --part widths. Without it both run.
const part = arg('part');
let count = 0;
const ok = (name) => { count++; console.log(`PASS ${name}`); };
const external = [];
let app, page, cdp;
async function launch() {
  ({ app, page } = await open(target(undefined, dataRoot)));
  page.on('request', (r) => !/^(app|data|blob):/.test(r.url()) && external.push(r.url()));
  cdp = await page.context().newCDPSession(page);
}
const size = async (width, height, scale = 1) => {
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false });
  await page.waitForFunction((w) => window.innerWidth === w, width);
};
const shot = async (name) => { await page.waitForTimeout(350); await page.screenshot({ path: path.join(dir, `${name}.png`) }); };
const noOverflow = async (where) => {
  const extra = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert(extra <= 0, `${where} is ${extra}px too wide`);
};
const background = () => page.evaluate(() => window.getComputedStyle(document.body).backgroundColor);
const theme = async (name) => {
  await settingsTab(page, 'My account');
  await page.getByRole('button', { name, exact: true }).click();
};
try {
  await launch();
  await size(1366, 768);
  await noOverflow('setup');
  await shot('setup-light');
  await setup(page);
  assert.deepEqual(await page.getByTestId('kpi').allTextContents(), ['0Products', '0Categories', '0Brands', '0Archived products']);
  await page.getByRole('button', { name: 'Import from CSV' }).click();
  await page.getByTestId('csv-file').setInputFiles(path.join(root, 'samples/dummy-products.csv'));
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await page.getByText('Import finished').waitFor();
  await page.getByRole('button', { name: 'Close' }).click();
  await nav(page, 'Home');
  await page.getByTestId('kpi').filter({ hasText: '10Products' }).waitFor();
  const text = await page.locator('main').innerText();
  assert(!/₹|profit|sales today|outstanding/i.test(text), 'dashboard shows figures that do not exist yet');
  await shot('home-light');
  ok('dashboard counts are the real catalog; no invented figures');

  const items = (await api(page, 'GET', '/products')).body.items;
  const photo = await page.evaluate(() => {
    const c = document.createElement('canvas'); c.width = 300; c.height = 300;
    const g = c.getContext('2d'); g.fillStyle = '#7fa8c9'; g.fillRect(0, 0, 300, 300); g.fillStyle = '#fff'; g.fillRect(90, 60, 120, 190); g.fillRect(50, 60, 200, 50);
    return c.toDataURL('image/jpeg');
  });
  assert.equal((await api(page, 'PUT', `/products/${items[1].id}/photo`, { photo })).status, 200);
  if (part !== 'widths') {
  await nav(page, 'Products');
  await page.getByTestId('product').nth(9).waitFor();
  await page.getByTestId('thumb').first().waitFor();
  assert(await page.getByTestId('thumb').count() >= 1);
  await shot('products-table-light');
  await page.getByRole('button', { name: 'Picture view' }).click();
  await page.getByTestId('product').nth(9).waitFor();
  await shot('products-grid-light');
  await page.getByLabel('Search').fill('no such thing');
  await page.getByText('No product matches this search').waitFor();
  await page.getByRole('button', { name: 'Clear search' }).click();
  await page.getByTestId('product').nth(9).waitFor();
  ok('table and picture view, one real photo and neutral placeholders, empty result can be cleared');

  await page.getByRole('button', { name: 'Table view' }).click();
  await page.getByText('10 Products · 64 variants').waitFor();
  const bar = page.getByRole('group', { name: 'Category', exact: true });
  await bar.getByRole('button', { name: 'शर्ट', exact: true }).click();
  await page.getByText('2 found').waitFor();
  await page.getByRole('group', { name: 'Subcategory' }).getByRole('button', { name: 'फ़ॉर्मल' }).click();
  await page.getByText('1 found').waitFor();
  assert.deepEqual(await page.getByTestId('size').allTextContents(), ['M', 'L', 'XL', 'M', 'L', 'XL']);
  await shot('products-category-light');
  await bar.getByRole('button', { name: 'All categories' }).click();
  await page.getByTestId('product').nth(9).waitFor();
  await page.getByRole('button', { name: 'Picture view' }).click();
  await page.getByText('Size: M, L, XL').first().waitFor();
  ok('categories and their types filter with one tap; every product shows its sizes');

  await page.getByRole('button', { name: items[1].name }).first().click();
  await page.getByRole('button', { name: 'Size × colour prices' }).click();
  await page.getByTestId('matrix').getByRole('button').first().click();
  await page.getByRole('dialog').getByText('Price history').waitFor();
  await shot('variant-light');
  await page.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Size × colour prices' }).click();
  await shot('product-detail-light');
  ok('size × colour matrix opens the variant');

  const light = await background();
  await theme('Dark');
  const dark = await background();
  assert.notEqual(light, dark);
  await quit(app);
  await launch();
  await size(1366, 768);
  assert.equal(await background(), dark);
  await shot('login-dark');
  await signIn(page);
  await page.getByTestId('shop-name').waitFor();
  await shot('home-dark');
  await nav(page, 'Products');
  await page.getByTestId('product').nth(9).waitFor();
  await shot('products-grid-dark');
  await page.getByRole('button', { name: 'Table view' }).click();
  await shot('products-table-dark');
  await theme('System');
  for (const [scheme, colour] of [['dark', dark], ['light', light]]) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.waitForFunction((c) => window.getComputedStyle(document.body).backgroundColor === c, colour);
  }
  await page.emulateMedia({ colorScheme: null });
  await theme('Light');
  ok('Light, Dark and System work; the choice survives a restart');

  await page.getByRole('button', { name: 'Narrow the menu' }).click();
  await nav(page, 'Products').catch(() => {});
  await page.getByRole('navigation').getByRole('button', { name: 'Home' }).focus();
  await page.keyboard.press('Tab');
  const billing=page.getByRole('navigation').getByRole('button',{name:'Billing',exact:true});
  assert(await billing.evaluate(button=>button===document.activeElement));
  await page.keyboard.press('Enter');
  await page.getByLabel(/Scan barcode or search/).waitFor();
  assert(await page.getByLabel(/Scan barcode or search/).evaluate(field=>field===document.activeElement));
  await billing.focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab'); // past Customers
  await page.keyboard.press('Enter');
  await page.getByTestId('product').first().waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.tagName), 'INPUT');
  await shot('products-narrow-menu');
  await page.getByRole('button', { name: 'Widen the menu' }).click();
  ok('menu narrows and works with the keyboard; the search box is ready for a scanner');

  }
  const tabs = ['Shop', 'Users', 'Permissions', 'Privacy', 'Devices', 'Backups', 'Activity log', 'My account'];
  async function tour(label) {
    const hindi = label.includes('hi');
    const word = (en, hi) => (hindi ? hi : en);
    await nav(page, word('Home', 'होम'));
    await page.getByTestId('shop-name').waitFor();
    await noOverflow(`home ${label}`);
    await shot(`home-${label}`);
    await nav(page, word('Products', 'प्रोडक्ट'));
    await page.getByTestId('product').nth(9).waitFor();
    await noOverflow(`products ${label}`);
    const actions = page.getByTestId('row-actions').first();
    if (await actions.count()) {
      const box = await actions.boundingBox();
      const width = await page.evaluate(() => document.documentElement.clientWidth);
      assert(box.x >= 0 && box.x + box.width <= width, `edit and history are off screen at ${label}`);
    }
    await shot(`products-${label}`);
    await page.getByRole('button', { name: items[1].name }).first().click();
    await page.getByTestId('variant').first().waitFor();
    await noOverflow(`product ${label}`);
    await shot(`product-${label}`);
    await page.getByRole('button', { name: word('Edit', 'बदलें'), exact: true }).first().click();
    await page.getByRole('dialog').waitFor();
    await noOverflow(`variant ${label}`);
    await page.getByRole('dialog').getByRole('button', { name: word('Close', 'बंद करें'), exact: true }).click();
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    await nav(page, word('Stock', 'स्टॉक'));
    await page.getByTestId('stock-card').first().waitFor();
    await noOverflow(`stock ${label}`);
    await shot(`stock-${label}`);
    await page.getByRole('tab').nth(1).click();
    await page.getByTestId('purchase-card').waitFor();
    await noOverflow(`purchases ${label}`);
    await shot(`purchases-${label}`);
    await page.getByRole('tab').nth(2).click();
    await page.getByTestId('order-card').waitFor();
    await noOverflow(`orders ${label}`);
    await shot(`orders-${label}`);
    await nav(page, word('Dealers', 'डीलर'));
    await page.getByTestId('dealer-card').waitFor();
    await noOverflow(`dealers ${label}`);
    await shot(`dealers-${label}`);
    await nav(page, word('Gallery', 'गैलरी'));
    await page.getByTestId('gallery-card').first().waitFor();
    await noOverflow(`gallery ${label}`);
    await shot(`gallery-${label}`);
    await nav(page, word('Customers', 'ग्राहक'));
    await page.getByLabel(word('Search name or phone', 'नाम या फ़ोन खोजें')).waitFor();
    await noOverflow(`customers ${label}`);
    await shot(`customers-${label}`);
    await nav(page, word('Technical test', 'तकनीकी जाँच'));
    await noOverflow(`test ${label}`);
    await nav(page, word('Settings', 'सेटिंग'));
    for (const [i, tab] of tabs.entries()) {
      await page.getByRole('tab').nth(i).click();
      if (!hindi) await page.getByRole('tab', { name: tab, exact: true, selected: true }).waitFor();
      await page.waitForTimeout(60);
      await noOverflow(`settings ${tab} ${label}`);
    }
  }
  if (part !== 'look') {
  const profile = { name: 'श्री लक्ष्मी टेक्सटाइल एंड गारमेंट ट्रेडिंग कंपनी', company: 'Sample Wholesale Textiles Private Limited', contactPerson: 'Demo Contact', phone: '9000000000', whatsapp: '', email: '', address: '', gstRegistered: false, gstin: '', pan: '', paymentTermsDays: 30, creditLimitPaise: 50000000 };
  const dealer = (await api(page, 'POST', '/suppliers', { requestId: crypto.randomUUID(), profile })).body;
  const [some] = (await api(page, 'GET', '/inventory')).body.items;
  assert.equal((await api(page, 'POST', '/purchase-orders', { requestId: crypto.randomUUID(), supplierId: dealer.id,
    dueDate: '2027-01-01', lines: [{variantId: some.variantId, quantity: 100, unitCostPaise: 45050}] })).status, 201);
  assert.equal((await api(page, 'POST', '/purchases', { requestId: crypto.randomUUID(), supplierId: dealer.id, invoiceNumber: 'SAMPLE/2025-26/000123', invoiceDate: '2025-06-01', lines: [{ variantId: some.variantId, quantity: 24, unitCostPaise: 45050 }] })).status, 201);
  for (const [w, h, scale] of [[1366, 768, 1], [1920, 1080, 1], [1093, 614, 1.25]]) { await size(w, h, scale); await tour(`${w}`); }
  await size(360, 740); await tour('phone-360');
  await size(430, 932); await tour('phone-430');
  await theme('Dark');
  await page.getByRole('button', { name: 'हिंदी' }).click();
  await size(390, 844);
  await tour('phone-390-hi-dark');
  await size(1366, 768);
  await tour('1366-hi-dark');
  ok('no sideways scrolling at 360, 390, 430, 1093 (125 %), 1366 and 1920 px, in English and Hindi');

  await page.getByRole('button', { name: 'English' }).click();
  }
  await signOut(page);
  await size(360, 740);
  await noOverflow('login 360');
  await shot('login-phone-dark');
  await page.getByLabel('Password').fill(owner.password);
  await page.getByRole('button', { name: 'Show what is typed' }).click();
  assert.equal(await page.getByLabel('Password').getAttribute('type'), 'text');
  await page.getByLabel('User name').fill(owner.username);
  await page.getByLabel('Password').press('Enter');
  await page.getByTestId('shop-name').waitFor();
  ok('sign-in: typed password can be shown, Enter submits');
  assert.deepEqual(external, []);
  ok('nothing was loaded from outside the app');
  console.log(`UI ALL PASS (${count})`);
} catch (e) {
  await onFailure(page, dataRoot, e);
} finally {
  if (app) await quit(app).catch(() => {});
  fs.rmSync(dataRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
