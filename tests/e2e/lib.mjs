import { _electron } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

export const root = path.resolve(import.meta.dirname, '../..');
export const shots = path.join(root, 'test-results');
fs.mkdirSync(shots, { recursive: true });
export const owner = { username: 'malik', password: 'dukaan-2026', pin: '4826' };
export const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? undefined : (process.argv[i + 1] ?? 'true');
};

export function target(exe, dataRoot) {
  const env = { ...process.env, GARMENT_DATA_ROOT: dataRoot, GARMENT_NO_DIALOG: '1' };
  delete env.ELECTRON_RUN_AS_NODE;
  // An installed app must not find Node or npm on PATH.
  if (exe) return { executablePath: exe, args: [], env: { ...env, PATH: 'C:\\Windows\\System32;C:\\Windows' } };
  return { executablePath: path.join(root, 'node_modules/electron/dist/electron.exe'), args: [path.join(root, 'apps/desktop')], env };
}

/** Opens the app and waits for its first usable screen: setup, or sign-in. Switches to English. */
export async function open(t) {
  const started = performance.now();
  const app = await _electron.launch({ ...t, timeout: 60_000 });
  const page = await app.firstWindow();
  page.setDefaultTimeout(12_000);
  await page.getByLabel(/^(Full name|पूरा नाम|User name|यूज़र नाम)/).first().waitFor({ timeout: 60_000 });
  const ms = Math.round(performance.now() - started);
  const english = page.getByRole('button', { name: 'English' });
  const englishForm = page.getByLabel(/^(Full name|User name)/).first();
  // The translated form may mount before the language button is available.
  await english.or(englishForm).first().waitFor();
  if (!await englishForm.isVisible()) {
    await english.click();
    await englishForm.waitFor();
  }
  return { app, page, ms };
}
export async function setup(page) {
  await page.getByLabel('Shop name').fill('Test Vastra');
  await page.getByLabel('Full name').fill('Shop Owner');
  await page.getByLabel('User name').fill(owner.username);
  await page.getByLabel(/^Password(?! again)/).fill(owner.password);
  await page.getByLabel('Password again').fill(owner.password);
  await page.getByLabel('Dealer PIN').fill(owner.pin);
  await page.getByRole('button', { name: 'Finish setup' }).click();
  const code = await takeRecoveryCode(page);
  await page.getByTestId('shop-name').filter({ hasText: 'Test Vastra' }).waitFor();
  return code;
}
export async function takeRecoveryCode(page) {
  const code = await page.getByTestId('recovery-code').textContent();
  await page.getByLabel('I have written it down').check();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByTestId('recovery-code').waitFor({ state: 'detached' });
  return code;
}
export async function signIn(page, username = owner.username, password = owner.password) {
  await page.getByLabel('User name').fill(username);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}
export async function signOut(page) {
  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await page.getByRole('button', { name: 'Sign in' }).waitFor();
}
export const nav = (page, name) => page.getByRole('navigation').getByText(name, { exact: true }).click();
export const settingsTab = async (page, name) => {
  await nav(page, 'Settings');
  await page.getByRole('tab', { name, exact: true }).click();
};
export const api = (page, method, route, body) =>
  page.evaluate(
    async ([m, r, b]) => {
      const headers = { 'content-type': 'application/json', 'x-session': sessionStorage.getItem('session') ?? '' };
      const res = await fetch(`/api/v1${r}`, { method: m, headers, body: b });
      return { status: res.status, body: await res.json() };
    },
    [method, route, body && JSON.stringify(body)],
  );
export const quit = async (app) => {
  const closed = app.waitForEvent('close');
  await app.evaluate(({ app }) => app.quit()).catch(() => {});
  await closed;
};
export async function onFailure(page, dataRoot, error) {
  await page?.screenshot({ path: path.join(shots, 'failure.png'), fullPage: true }).catch(() => {});
  console.error('FAIL', error);
  try { console.error(fs.readFileSync(path.join(dataRoot, 'app.log'), 'utf8').slice(-3000)); } catch { /* no log yet */ }
  process.exitCode = 1;
}

/** The page must fit the window. React redraws just after a resize, so it gets two seconds to settle; an overflow that stays fails and names its cause. */
export async function fits(page, what) {
  const inside = () => document.documentElement.scrollWidth <= window.innerWidth;
  const first = await page.evaluate(inside);
  if (first) return;
  const from = Date.now();
  try { await page.waitForFunction(inside, null, { timeout: 2000 }); } catch {
    const wide = await page.evaluate(() => [...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1)
      .slice(0, 8).map((e) => e.tagName + '.' + String(e.className).slice(0, 60) + ' ' + Math.round(e.getBoundingClientRect().right)));
    throw new Error(what + ' overflow: ' + wide.join(' | '));
  }
  console.log('NOTE ' + what + ' fitted ' + (Date.now() - from) + ' ms after the resize');
}
