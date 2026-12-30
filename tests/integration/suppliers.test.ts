import { expect, test } from 'vitest';
import { isGstin } from '@garment/contracts';
import { TOKEN, addUser, start } from '../server';

const gstin = [...'0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map(x => '27AAPFU0939F1Z' + x).find(isGstin)!;
const profile = { name: 'Sample Textiles', company: 'Sample Trading', contactPerson: 'Demo Contact', phone: '9000000000', whatsapp: '', email: 'sample@example.test', address: 'Demo address', gstRegistered: true, gstin, pan: 'AAPFU0939F', paymentTermsDays: 30, creditLimitPaise: 1000000 };

test('dealer CRUD, retry, search, validation, audit and archive/restore', async () => {
  const b = await start();
  const make = { requestId: 'sample-request-001', profile };
  const first = await b.desktop('POST', '/suppliers', make);
  expect(first.status).toBe(201);
  expect(first.body).toMatchObject({ ...profile, version: 1, active: true });
  const id = first.body.id;
  expect((await b.desktop('POST', '/suppliers', make)).body.id).toBe(id);
  expect((await b.desktop('POST', '/suppliers', { ...make, profile: { ...profile, phone: '9111111111' } })).status).toBe(409);
  expect((await b.desktop('GET', '/suppliers?q=Textiles')).body).toMatchObject({ total: 1, items: [{ id }] });
  expect((await b.desktop('GET', '/suppliers?q=not-found')).body.total).toBe(0);
  expect((await b.desktop('GET', '/suppliers?page=-1')).status).toBe(400);
  expect((await b.desktop('POST', '/suppliers', { ...make, requestId: 'invalid-001', profile: { ...profile, gstin: 'invalid' } })).status).toBe(400);
  const route = '/suppliers/' + id;
  const changed = { profile: { ...profile, name: 'Updated Textiles' }, version: 1, active: true };
  expect((await b.desktop('PUT', route, changed)).body).toMatchObject({ name: 'Updated Textiles', version: 2 });
  expect((await b.desktop('PUT', route, changed)).status).toBe(409);
  expect((await b.desktop('PUT', route, { ...changed, version: 2, active: false })).body.active).toBe(false);
  expect((await b.desktop('GET', '/suppliers')).body.total).toBe(0);
  expect((await b.desktop('GET', '/suppliers?status=archived')).body.items[0].id).toBe(id);
  expect((await b.desktop('PUT', route, { ...changed, version: 3, active: true })).body).toMatchObject({ active: true, version: 4 });
  const audit = (await b.desktop('GET', '/audit')).body;
  expect(audit.filter((a: { action: string }) => a.action.startsWith('supplier.')).map((a: { action: string }) => a.action)).toEqual(['supplier.restore', 'supplier.archive', 'supplier.update', 'supplier.create']);
  expect(JSON.stringify(audit)).not.toContain(gstin);
});

test('dealer data is never returned to a non-admin even with purchase permission', async () => {
  const b = await start();
  const created = await b.desktop('POST', '/suppliers', { requestId: 'private-request-001', profile });
  const id = created.body.id;
  const admin = await addUser(b, 'admin');
  expect((await admin.as('GET', '/suppliers/' + id)).status).toBe(200);
  for (const role of ['cashier', 'manager'] as const) {
    const person = await addUser(b, role);
    expect((await person.as('GET', '/suppliers')).status).toBe(403);
    expect((await person.as('GET', '/suppliers/' + id)).status).toBe(403);
    expect((await person.as('POST', '/suppliers', { requestId: 'blocked-request', profile })).status).toBe(403);
    expect((await person.as('PUT', '/suppliers/' + id, { version: 1, profile, active: false })).status).toBe(403);
  }
  expect((await b.desktop('GET', '/suppliers', undefined, TOKEN, '')).status).toBe(401);
});
