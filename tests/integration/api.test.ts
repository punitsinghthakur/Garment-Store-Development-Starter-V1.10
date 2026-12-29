import http from 'node:http';
import net from 'node:net';
import { expect, test } from 'vitest';
import { startBackend } from '../../apps/backend/src/app';
import { isPrivateIPv4 } from '../../apps/backend/src/lan';
import { PairingService } from '../../apps/backend/src/services';
import { onCleanup, pinned, tempDir, type Reply } from '../helpers';

const TOKEN = 'desktop-token';
const freePort = () =>
  new Promise<number>((resolve) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address() as net.AddressInfo;
      s.close(() => resolve(port));
    });
  });

async function start(dir = tempDir()) {
  const lanPort = await freePort();
  const backend = await startBackend({ dataDir: dir, desktopToken: TOKEN, lanPort, lanAddresses: () => ['127.0.0.1'] });
  let closed = false;
  const close = async () => {
    if (!closed) await backend.close();
    closed = true;
  };
  onCleanup(close);
  const desktop = async (method: string, route: string, body?: unknown, token = TOKEN): Promise<Reply> => {
    const res = await fetch(`http://127.0.0.1:${backend.port}/api/v1${route}`, {
      method,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };
  return { ...backend, close, desktop, lanPort };
}
type Backend = Awaited<ReturnType<typeof start>>;

async function pair(b: Backend) {
  await b.desktop('PUT', '/lan', { enabled: true });
  const qr = (await b.desktop('POST', '/pairing/offer')).body;
  const link = { port: qr.port as number, fingerprint: qr.fingerprint as string };
  const ticket = (await pinned(link, 'POST', '/pairing/request', { nonce: qr.nonce, deviceName: 'Phone' })).body;
  const redeem = () => pinned(link, 'POST', '/pairing/redeem', ticket);
  return { qr, link, ticket, redeem };
}
async function paired(b: Backend) {
  const p = await pair(b);
  await b.desktop('POST', `/pairing/${p.ticket.requestId}/approve`);
  const { token, deviceId } = (await p.redeem()).body;
  return { ...p, deviceId: deviceId as string, phone: { ...p.link, token: token as string } };
}
const sample = { requestId: 'request-0001', name: 'Kurta', quantity: 3 };

test('desktop API: health is minimal, the rest needs the token, input is validated', async () => {
  const b = await start();
  const health = await b.desktop('GET', '/health', undefined, 'none');
  expect(Object.keys(health.body).sort()).toEqual(['serverId', 'status']);
  expect((await b.desktop('GET', '/samples', undefined, 'wrong')).status).toBe(401);
  expect((await b.desktop('POST', '/samples', { ...sample, quantity: -1 })).status).toBe(400);
  expect((await b.desktop('GET', '/samples')).body).toEqual([]);
});

test('retried save returns the same record; reused id with other data is refused', async () => {
  const b = await start();
  const replies = await Promise.all([1, 2, 3].map(() => b.desktop('POST', '/samples', sample)));
  expect(new Set(replies.map((r) => r.body.id)).size).toBe(1);
  expect((await b.desktop('POST', '/samples', { ...sample, quantity: 9 })).status).toBe(409);
  expect((await b.desktop('GET', '/samples')).body).toHaveLength(1);
  const { code } = replies[0].body;
  expect((await b.desktop('GET', `/barcodes/${code}`)).body.name).toBe('Kurta');
  expect((await b.desktop('GET', '/barcodes/NOPE')).status).toBe(404);
});

test('LAN is off by default and its setting survives a restart', async () => {
  const dir = tempDir();
  const b = await start(dir);
  expect((await b.desktop('GET', '/lan')).body).toMatchObject({ enabled: false, hosts: [] });
  expect((await b.desktop('POST', '/pairing/offer')).status).toBe(400);
  const { fingerprint } = (await b.desktop('PUT', '/lan', { enabled: true })).body;
  await b.close();
  const again = await start(dir);
  expect((await again.desktop('GET', '/lan')).body).toMatchObject({ enabled: true, fingerprint });
});

test('pairing: owner approval, single-use code and token, device limits, revocation', async () => {
  const b = await start();
  const { qr, link, ticket, redeem } = await pair(b);
  expect(JSON.stringify(qr)).not.toContain(TOKEN);
  expect((await redeem()).body).toEqual({ state: 'pending' });
  const reuse = await pinned(link, 'POST', '/pairing/request', { nonce: qr.nonce, deviceName: 'Thief' });
  expect(reuse.status).toBe(403);
  expect((await pinned(link, 'POST', '/pairing/redeem', { ...ticket, secret: 'x'.repeat(43) })).status).toBe(403);

  await b.desktop('POST', `/pairing/${ticket.requestId}/approve`);
  const { token, deviceId } = (await redeem()).body;
  expect((await redeem()).status).toBe(403);
  const phone = { ...link, token };
  expect((await pinned(phone, 'POST', '/samples', sample)).body.source).toBe(`device:${deviceId}`);
  expect((await b.desktop('GET', '/samples')).body).toHaveLength(1);
  expect((await pinned(phone, 'GET', '/status')).body).not.toHaveProperty('dataDir');
  for (const [m, r] of [['GET', '/backups'], ['PUT', '/lan'], ['GET', '/devices'], ['POST', '/pairing/offer']]) {
    expect((await pinned(phone, m, r, m === 'PUT' ? { enabled: false } : undefined)).status).toBe(403);
  }
  expect((await pinned({ ...link, token: TOKEN }, 'GET', '/samples')).status).toBe(401);
  await b.desktop('DELETE', `/devices/${deviceId}`);
  expect((await pinned(phone, 'GET', '/samples')).status).toBe(401);
});

test('rejected device gets no token', async () => {
  const b = await start();
  const { ticket, redeem } = await pair(b);
  await b.desktop('POST', `/pairing/${ticket.requestId}/reject`);
  expect((await redeem()).body).toEqual({ state: 'rejected' });
  expect((await b.desktop('GET', '/devices')).body).toEqual([]);
});

test('wrong certificate is refused and plain HTTP does not work on the LAN port', async () => {
  const b = await start();
  const { link } = await pair(b);
  await expect(pinned({ ...link, fingerprint: '0'.repeat(64) }, 'GET', '/health')).rejects.toThrow('PIN_MISMATCH');
  await expect(fetch(`http://127.0.0.1:${b.lanPort}/api/v1/health`)).rejects.toThrow();
});

test('LAN off cuts the phone; back on, it reconnects with the same identity', async () => {
  const b = await start();
  const { phone } = await paired(b);
  await b.desktop('PUT', '/lan', { enabled: false });
  await expect(pinned(phone, 'POST', '/samples', sample)).rejects.toThrow();
  expect((await b.desktop('GET', '/samples')).body).toEqual([]);
  await b.desktop('PUT', '/lan', { enabled: true });
  expect((await pinned(phone, 'GET', '/samples')).status).toBe(200);
});

test('lost answer: the save committed, and the retry finds it', async () => {
  const b = await start();
  await new Promise<void>((resolve) => {
    const req = http.request({
      port: b.port, host: '127.0.0.1', path: '/api/v1/samples', method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` },
    });
    req.on('response', (res) => { res.destroy(); resolve(); });
    req.on('error', () => resolve());
    req.end(JSON.stringify(sample));
  });
  expect((await b.desktop('POST', '/samples', sample)).status).toBe(201);
  expect((await b.desktop('GET', '/samples')).body).toHaveLength(1);
});

test('restore over the API revokes phones and keeps the server identity', async () => {
  const b = await start();
  const { phone, qr } = await paired(b);
  const { name } = (await b.desktop('POST', '/backups')).body;
  await b.desktop('POST', '/samples', sample);
  expect((await b.desktop('POST', `/backups/${name}/restore`)).status).toBe(201);
  expect((await b.desktop('GET', '/samples')).body).toEqual([]);
  expect((await pinned(phone, 'GET', '/samples')).status).toBe(401);
  expect((await b.desktop('GET', '/health')).body.serverId).toBe(qr.serverId);
});

test('pairing codes expire and guesses are limited', async () => {
  const b = await start();
  let time = 1_000_000;
  const service = new PairingService(b.store, () => time);
  const { nonce } = service.createOffer();
  time += 5 * 60_000 + 1;
  expect(() => service.request(nonce, 'Phone', '192.168.1.5')).toThrow(/expired/);
  for (let i = 0; i < 9; i++) expect(() => service.request('WRONG', 'x', '192.168.1.5')).toThrow(/invalid/);
  expect(() => service.request('WRONG', 'x', '192.168.1.5')).toThrow(/Too many/);
});

test('only private addresses count as LAN', () => {
  expect(['10.1.2.3', '172.31.0.1', '192.168.29.24'].every(isPrivateIPv4)).toBe(true);
  expect(['8.8.8.8', '172.32.0.1', '169.254.1.1', '127.0.0.1', '0.0.0.0'].some(isPrivateIPv4)).toBe(false);
});
