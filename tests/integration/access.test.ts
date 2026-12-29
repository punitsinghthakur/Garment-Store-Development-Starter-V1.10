import { expect, test } from 'vitest';
import {
  PERMISSIONS, PROFIT_SURFACES, ROLES, financialYear, isGstin, storeProfileSchema, type Role,
} from '@garment/contracts';
import { AccountService, canSeeProfit } from '../../apps/backend/src/accounts';
import { Store } from '../../apps/backend/src/store';
import { onCleanup, pinned, tempDir } from '../helpers';
import { TOKEN, owner, paired, shop, start, type Backend } from '../server';

const password = 'password-123';
async function addUser(b: Backend, role: Role) {
  const r = await b.desktop('POST', '/users', { username: role, displayName: role, password, role });
  expect(r.status).toBe(201);
  const session = await b.login(role, password);
  const as = (method: string, route: string, body?: unknown) => b.desktop(method, route, body, TOKEN, session);
  return { id: r.body.id as string, as };
}

test('first run: only setup is possible, once, with real validation', async () => {
  const b = await start(tempDir(), true);
  expect((await b.desktop('GET', '/session')).body).toMatchObject({ setupNeeded: true, user: null });
  expect((await b.desktop('GET', '/samples')).status).toBe(401);
  const post = (store: object, o: object = owner) => b.desktop('POST', '/setup', { store: { ...shop, ...store }, owner: o });
  expect((await post({ gstRegistered: true, gstin: '27AAPFU0939F1ZX' })).status).toBe(400);
  expect((await post({}, { ...owner, pin: '12345' })).status).toBe(400);
  expect((await post({}, { ...owner, password: 'short' })).status).toBe(400);
  expect((await post({ logo: `data:image/png;base64,${Buffer.from('not a picture').toString('base64')}` })).status).toBe(400);
  const both = await Promise.all([post({}), post({ name: 'Other' })]);
  expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
  expect(b.store.db.prepare('SELECT count(*) FROM stores').pluck().get()).toBe(1);
});

test('store settings: saved, audited, and a stale edit is refused', async () => {
  const b = await start();
  const { version, currency, timezone, ...profile } = (await b.desktop('GET', '/store')).body;
  expect({ currency, timezone }).toEqual({ currency: 'INR', timezone: 'Asia/Kolkata' });
  const next = { ...profile, name: 'नया नाम', gstRegistered: true, gstin: '27aapfu0939f1zv' };
  expect((await b.desktop('PUT', '/store', { version, profile: next })).body).toMatchObject({
    name: 'नया नाम', gstin: '27AAPFU0939F1ZV', version: version + 1,
  });
  expect((await b.desktop('PUT', '/store', { version, profile })).status).toBe(409);
  expect((await b.desktop('GET', '/audit')).body[0]).toMatchObject({ actor: owner.username, action: 'store.update' });
});

test('every desktop route refuses roles without the permission', async () => {
  const b = await start();
  const cashier = await addUser(b, 'cashier');
  const staff = await addUser(b, 'staff');
  expect((await cashier.as('GET', '/samples')).status).toBe(200);
  expect((await staff.as('GET', '/samples')).status).toBe(403);
  const routes: [string, string, object?][] = [
    ['GET', '/users'], ['POST', '/users', { username: 'evil', displayName: 'x', password, role: 'owner' }],
    ['PATCH', `/users/${cashier.id}`, { role: 'owner' }], ['PUT', `/users/${staff.id}/password`, { password }],
    ['GET', '/roles'], ['PUT', '/roles/cashier', { permissions: PERMISSIONS }],
    ['GET', '/settings/profit'], ['PUT', '/settings/profit', { enabled: true, surfaces: { dashboard: true, reports: true, product: true, notifications: true }, roles: ['cashier'] }],
    ['PUT', '/store', { version: 1, profile: shop }], ['GET', '/audit'], ['GET', '/backups'], ['POST', '/backups'],
    ['POST', '/backups/x.sqlite/restore', { currentPassword: password }], ['GET', '/lan'], ['PUT', '/lan', { enabled: true }],
    ['POST', '/pairing/offer'], ['GET', '/pairing/pending'], ['POST', '/pairing/x/approve'], ['GET', '/devices'], ['DELETE', '/devices/x'],
    ['POST', '/auth/recovery-code', { currentPassword: password }],
    ['PUT', '/auth/admin-pin', { currentPassword: password, pin: '1234' }],
  ];
  for (const [m, r, body] of routes) expect([m, r, (await cashier.as(m, r, body)).status]).toEqual([m, r, 403]);
});

test('admin manages staff but cannot reach owner powers', async () => {
  const b = await start();
  const admin = await addUser(b, 'admin');
  const users = (await admin.as('GET', '/users')).body as { id: string; username: string }[];
  expect(JSON.stringify(users)).not.toMatch(/hash|scrypt/);
  const ownerId = users.find((u) => u.username === owner.username)!.id;
  const made = await admin.as('POST', '/users', { username: 'ravi', displayName: 'Ravi', password, role: 'staff' });
  expect(made.status).toBe(201);
  const denied: [string, string, object][] = [
    ['POST', '/users', { username: 'two', displayName: 'x', password, role: 'admin' }],
    ['PATCH', `/users/${made.body.id}`, { role: 'admin' }],
    ['PATCH', `/users/${ownerId}`, { active: false }],
    ['PUT', `/users/${ownerId}/password`, { password }],
    ['PUT', '/roles/admin', { permissions: [] }],
  ];
  for (const [m, r, body] of denied) expect([r, (await admin.as(m, r, body)).status]).toEqual([r, 403]);
  expect((await b.desktop('PATCH', `/users/${ownerId}`, { role: 'staff' })).status).toBe(400);
  expect((await b.desktop('PATCH', `/users/${ownerId}`, { active: false })).status).toBe(400);
  expect((await b.desktop('PUT', '/roles/owner', { permissions: [] })).status).toBe(400);
});

test('permission changes, disabling and password reset act at once', async () => {
  const b = await start();
  const cashier = await addUser(b, 'cashier');
  await b.desktop('PUT', '/roles/cashier', { permissions: ['audit.view'] });
  expect((await cashier.as('GET', '/samples')).status).toBe(403);
  expect((await cashier.as('GET', '/audit')).status).toBe(200);
  await b.desktop('PUT', `/users/${cashier.id}/password`, { password: 'new-password-1' });
  expect((await cashier.as('GET', '/audit')).status).toBe(401);
  expect(await b.login('cashier', password)).toBeUndefined();
  const session = await b.login('cashier', 'new-password-1');
  await b.desktop('PATCH', `/users/${cashier.id}`, { active: false });
  expect((await b.desktop('GET', '/audit', undefined, TOKEN, session)).status).toBe(401);
  expect(await b.login('cashier', 'new-password-1')).toBeUndefined();
});

test('own password: needs the old one and ends other sessions only', async () => {
  const b = await start();
  const other = await b.login(owner.username, owner.password);
  const change = (currentPassword: string) => b.desktop('PUT', '/auth/password', { currentPassword, newPassword: 'changed-2026' });
  expect((await change('wrong')).status).toBe(403);
  expect((await change(owner.password)).status).toBe(200);
  expect((await b.desktop('GET', '/users', undefined, TOKEN, other)).status).toBe(401);
  expect((await b.desktop('GET', '/users')).status).toBe(200);
  expect((await b.desktop('POST', '/auth/logout')).status).toBe(200);
  expect((await b.desktop('GET', '/users')).status).toBe(401);
});

test('five wrong passwords lock that name on that device only, even in parallel', async () => {
  const b = await start();
  const { device, signIn } = await paired(b);
  const guess = () => pinned(device, 'POST', '/auth/login', { username: owner.username, password: 'guess-guess' });
  const codes = (await Promise.all(Array.from({ length: 8 }, guess))).map((r) => r.status);
  expect(codes.filter((c) => c === 401)).toHaveLength(5);
  expect(codes.filter((c) => c === 429)).toHaveLength(3);
  expect(await signIn()).toBeUndefined();
  expect(await b.login(owner.username, owner.password)).toBeTruthy();
});

test('a session works only on the device it was made on', async () => {
  const b = await start();
  const { phone, device, deviceId } = await paired(b);
  expect((await pinned(phone, 'GET', '/samples')).status).toBe(200);
  expect((await pinned({ ...device, session: b.session }, 'GET', '/samples')).status).toBe(401);
  expect((await b.desktop('GET', '/samples', undefined, TOKEN, phone.session)).status).toBe(401);
  expect((await pinned(phone, 'GET', '/users')).status).toBe(403);
  await b.desktop('DELETE', `/devices/${deviceId}`);
  expect(b.store.db.prepare('SELECT count(*) FROM sessions WHERE channel LIKE ?').pluck().get('device:%')).toBe(0);
});

test('sessions and lockouts expire; secrets are never stored or logged in clear', async () => {
  const store = await Store.open(tempDir());
  onCleanup(() => store.close());
  let time = Date.now();
  const accounts = new AccountService(store, () => time);
  await accounts.setup({ store: storeProfileSchema.parse(shop), owner });
  const { token } = await accounts.login(owner.username, owner.password, 'desktop');
  expect(accounts.userOf(token, 'desktop')?.hasPin).toBe(true);
  for (let i = 0; i < 5; i++) await expect(accounts.login('dukaan-2026', 'x', 'desktop')).rejects.toThrow(/Wrong/);
  await expect(accounts.login('dukaan-2026', 'x', 'desktop')).rejects.toThrow(/Too many/);
  time += 5 * 60_000 + 1;
  await expect(accounts.login('dukaan-2026', 'x', 'desktop')).rejects.toThrow(/Wrong/);
  time += 12 * 3600_000;
  expect(accounts.userOf(token, 'desktop')).toBeNull();
  const dump = ['users', 'sessions', 'audit_logs', 'settings', 'stores'].map((t) => JSON.stringify(store.db.prepare(`SELECT * FROM ${t}`).all())).join();
  for (const secret of [owner.password, `"${owner.pin}"`, token]) expect(dump).not.toContain(secret);
  expect(() => store.db.exec('DELETE FROM audit_logs')).toThrow(/append-only/);
  expect(() => store.db.exec(`UPDATE audit_logs SET actor = 'x'`)).toThrow(/append-only/);
});

test('profit is hidden from everyone by default and needs all three switches', async () => {
  const b = await start();
  const cashier = await addUser(b, 'cashier');
  const off = { dashboard: false, reports: false, product: false, notifications: false };
  expect((await b.desktop('GET', '/session')).body.profit).toEqual(off);
  const set = (enabled: boolean, roles: string[]) =>
    b.desktop('PUT', '/settings/profit', { enabled, surfaces: { ...off, reports: true }, roles });
  await set(true, []);
  expect((await b.desktop('GET', '/session')).body.profit).toEqual({ ...off, reports: true });
  expect((await cashier.as('GET', '/session')).body.profit).toEqual(off);
  await set(true, ['cashier']);
  expect((await cashier.as('GET', '/session')).body.profit).toEqual({ ...off, reports: true });
  await set(false, ['cashier']);
  expect((await cashier.as('GET', '/session')).body.profit).toEqual(off);
  for (const role of ROLES) for (const surface of PROFIT_SURFACES) {
    const all = { dashboard: true, reports: true, product: true, notifications: true };
    expect(canSeeProfit({ enabled: false, surfaces: all, roles: ['cashier'] }, surface, role)).toBe(false);
  }
});

test('demoted admin loses the dealer PIN; default grants are known permissions', async () => {
  const b = await start();
  const admin = await addUser(b, 'admin');
  expect((await admin.as('PUT', '/auth/admin-pin', { currentPassword: password, pin: '9081' })).status).toBe(200);
  expect((await b.desktop('PATCH', `/users/${admin.id}`, { role: 'staff' })).body.hasPin).toBe(false);
  const rows = b.store.db.prepare('SELECT DISTINCT permission FROM role_permissions').pluck().all();
  expect(rows.filter((p) => !(PERMISSIONS as readonly unknown[]).includes(p))).toEqual([]);
  const cashier = (await b.desktop('GET', '/roles')).body.cashier;
  expect(cashier).toEqual(['sales.bill', 'stock.view']);
});

test('GSTIN check digit and financial year', () => {
  expect(isGstin('27AAPFU0939F1ZV')).toBe(true);
  expect(isGstin('27AAPFU0939F1ZA')).toBe(false);
  expect(financialYear({ year: 2027, month: 3 }, 4)).toBe('2026-27');
  expect(financialYear({ year: 2027, month: 4 }, 4)).toBe('2027-28');
  expect(financialYear({ year: 2099, month: 5 }, 4)).toBe('2099-00');
  expect(financialYear({ year: 2027, month: 1 }, 1)).toBe('2027');
});

const codeForm = /^([A-HJ-NP-Z2-9]{4}-){4}[A-HJ-NP-Z2-9]{4}$/;
test('recovery code: resets a forgotten owner password once, then a new code is needed', async () => {
  const b = await start(tempDir(), true);
  const made = (await b.desktop('POST', '/setup', { store: shop, owner })).body;
  const code = made.recoveryCode as string;
  expect(code).toMatch(codeForm);
  const recover = (c: string, newPassword: string, username = owner.username) =>
    b.desktop('POST', '/auth/recover', { username, code: c, newPassword });
  expect((await recover('ABCD-ABCD-ABCD-ABCD-ABCD', 'new-pass-111')).status).toBe(403);
  for (let i = 0; i < 5; i++) await b.login(owner.username, 'forgotten-it');
  const done = await recover(` ${code.toLowerCase().replaceAll('-', ' ')} `, 'new-pass-111');
  expect(done.status).toBe(200);
  expect(done.body.recoveryCode).toMatch(codeForm);
  expect(done.body.recoveryCode).not.toBe(code);
  expect((await b.desktop('GET', '/users', undefined, TOKEN, made.token)).status).toBe(401);
  expect((await b.desktop('GET', '/users', undefined, TOKEN, done.body.token)).status).toBe(200);
  expect(await b.login(owner.username, owner.password)).toBeUndefined();
  expect((await recover(code, 'new-pass-222')).status).toBe(403);
  expect((await recover(done.body.recoveryCode, 'new-pass-333')).status).toBe(200);
  const dump = ['users', 'audit_logs'].map((t) => JSON.stringify(b.store.db.prepare(`SELECT * FROM ${t}`).all())).join();
  for (const c of [code, done.body.recoveryCode]) {
    expect(dump).not.toContain(c);
    expect(dump).not.toContain(c.replaceAll('-', ''));
  }
});

test('recovery code: guesses are limited, phones cannot use it, renewal needs the password', async () => {
  const b = await start();
  const { device } = await paired(b);
  const body = { username: owner.username, code: 'ABCDABCDABCDABCDABCD', newPassword: 'new-pass-111' };
  expect((await pinned(device, 'POST', '/auth/recover', body)).status).toBe(403);
  const renew = (currentPassword: string) => b.desktop('POST', '/auth/recovery-code', { currentPassword });
  expect((await renew('wrong')).status).toBe(403);
  const fresh = (await renew(owner.password)).body.recoveryCode;
  expect(fresh).toMatch(codeForm);
  const codes = (await Promise.all(Array.from({ length: 7 }, () => b.desktop('POST', '/auth/recover', body)))).map((r) => r.status);
  expect(codes.filter((c) => c === 403)).toHaveLength(5);
  expect(codes.filter((c) => c === 429)).toHaveLength(2);
  expect((await b.desktop('POST', '/auth/recover', { ...body, code: fresh })).status).toBe(429);
  expect(await b.login(owner.username, owner.password)).toBeTruthy();
});
