// Setup, users, permissions and privacy through the real desktop screens.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { api, nav, onFailure, open, quit, settingsTab, setup, shots, signIn, signOut, takeRecoveryCode, target } from './lib.mjs';

const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'garment-access-'));
let count = 0;
const ok = (name) => { count++; console.log(`PASS ${name}`); };
let app, page;
try {
  ({ app, page } = await open(target(undefined, dataRoot)));
  await page.getByRole('button', { name: 'Finish setup' }).click();
  await page.getByText('Please correct the marked fields').waitFor();
  assert.equal((await api(page, 'GET', '/session')).body.setupNeeded, true);
  await page.screenshot({ path: path.join(shots, 'setup.png'), fullPage: true });
  ok('empty setup form is refused and marks its fields');
  const code = await setup(page);
  await page.screenshot({ path: path.join(shots, 'home.png') });
  assert.equal(await page.getByRole('navigation').getByText(/profit|मुनाफ़ा/i).count(), 0);
  ok('setup creates the shop and signs the owner in; no Profit in navigation');

  await settingsTab(page, 'Shop');
  await page.getByLabel('Shop address').fill('Station Road');
  await page.getByLabel('GST registered').click();
  await page.getByLabel('GSTIN').fill('27AAPFU0939F1ZX');
  assert(await page.getByRole('button', { name: 'Save', exact: true }).isDisabled());
  await page.getByLabel('GSTIN').fill('27AAPFU0939F1ZV');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByText('Saved').waitFor();
  assert.equal((await api(page, 'GET', '/store')).body.gstin, '27AAPFU0939F1ZV');
  await page.screenshot({ path: path.join(shots, 'settings-shop.png'), fullPage: true });
  ok('shop settings save; a wrong GSTIN cannot be saved');

  await settingsTab(page, 'Privacy');
  const master = page.getByLabel('Show profit in the app');
  assert.equal(await master.isChecked(), false);
  assert((await api(page, 'GET', '/session')).body.profit.reports === false);
  await page.screenshot({ path: path.join(shots, 'settings-privacy.png'), fullPage: true });
  ok('profit is off by default');

  await settingsTab(page, 'Users');
  await page.getByLabel('Full name').fill('Ravi');
  await page.getByLabel('User name').fill('ravi');
  await page.getByLabel('Password').fill('ravi-pass-1');
  await page.getByRole('button', { name: 'Add user' }).click();
  await page.getByTestId('user-ravi').waitFor();
  await page.screenshot({ path: path.join(shots, 'settings-users.png'), fullPage: true });
  await settingsTab(page, 'Permissions');
  await page.getByLabel('cashier audit.view').waitFor();
  await page.screenshot({ path: path.join(shots, 'settings-permissions.png'), fullPage: true });
  ok('owner adds a cashier');

  await signOut(page);
  await signIn(page, 'ravi', 'wrong-pass');
  await page.getByText('Wrong user name or password').waitFor();
  await signIn(page, 'ravi', 'ravi-pass-1');
  await page.getByTestId('shop-name').waitFor();
  await nav(page, 'Settings');
  assert.deepEqual(await page.getByRole('tab').allTextContents(), ['My account']);
  await nav(page, 'Technical test');
  await page.getByRole('heading', { name: 'Sample records' }).waitFor();
  assert.equal((await api(page, 'GET', '/users')).status, 403);
  ok('cashier sees only what the role allows, in the screens and in the API');

  await signOut(page);
  await page.getByRole('button', { name: 'Owner forgot the password?' }).click();
  await page.getByLabel('User name').fill('malik');
  await page.getByLabel('Recovery code').fill(code.toLowerCase());
  await page.getByLabel('New password').fill('remember-this-1');
  await page.getByLabel('Password again').fill('remember-this-1');
  await page.screenshot({ path: path.join(shots, 'recover.png') });
  await page.getByRole('button', { name: 'Set new password' }).click();
  await page.getByTestId('recovery-code').waitFor();
  await page.screenshot({ path: path.join(shots, 'recovery-code.png') });
  assert.notEqual(await takeRecoveryCode(page), code);
  await signOut(page);
  await signIn(page, 'malik', 'remember-this-1');
  await page.getByTestId('shop-name').waitFor();
  ok('forgotten owner password is reset with the recovery code, which is then replaced');
  await settingsTab(page, 'My account');
  const form = page.locator('form').filter({ has: page.getByLabel('New password', { exact: true }) });
  const save = form.getByRole('button', { name: 'Save', exact: true });
  const [current, next, again] = ['Current password', 'New password', 'New password (2)'].map((l) => form.getByLabel(l, { exact: true }));
  await current.fill('not-the-password');
  await next.fill('short');
  await again.fill('short');
  await form.getByText('At least 8 characters').waitFor();
  assert.equal(await next.getAttribute('aria-invalid'), 'true');
  assert(await save.isDisabled());
  await next.fill('changed-pass-1');
  await again.fill('changed-pass-1');
  await save.click();
  await form.getByText('Wrong password').waitFor();
  assert.equal(await next.inputValue(), 'changed-pass-1');
  await current.fill('remember-this-1');
  await save.click();
  await form.getByText('Saved', { exact: true }).waitFor();
  await signOut(page);
  await signIn(page, 'malik', 'changed-pass-1');
  await page.getByTestId('shop-name').waitFor();
  ok('changing the password explains the rule, keeps the new one after a wrong current password, and works');
  await settingsTab(page, 'Activity log');
  await page.getByTestId('audit').filter({ hasText: 'login.failed' }).waitFor();
  ok('activity log shows the failed sign-in');
  console.log(`ACCESS ALL PASS (${count})`);
} catch (e) {
  await onFailure(page, dataRoot, e);
} finally {
  if (app) await quit(app).catch(() => {});
  fs.rmSync(dataRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
