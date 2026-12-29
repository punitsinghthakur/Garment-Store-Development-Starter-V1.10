import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { inject } from 'vitest';
import type { Role } from '@garment/contracts';
import { startBackend } from '../apps/backend/src/app';
import { TOKEN, owner, shop } from './fixtures';
import { onCleanup, pinned, tempDir, type Reply } from './helpers';

export { TOKEN, owner, shop };
const freePort = () =>
  new Promise<number>((resolve) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address() as net.AddressInfo;
      s.close(() => resolve(port));
    });
  });

/** Starts a real server. Unless `fresh`, the shop is set up and the owner is signed in. */
export async function start(dir = tempDir(), fresh = false) {
  const template = inject('template');
  const copied = !fresh && fs.readdirSync(dir).length === 0;
  if (copied) fs.cpSync(template.dir, dir, { recursive: true });
  else if (fresh) fs.copyFileSync(path.join(template.dir, 'tls-identity.json'), path.join(dir, 'tls-identity.json'));
  const lanPort = await freePort();
  const backend = await startBackend({ dataDir: dir, desktopToken: TOKEN, lanPort, lanAddresses: () => ['127.0.0.1'] });
  let closed = false;
  const close = async () => {
    if (!closed) await backend.close();
    closed = true;
  };
  onCleanup(close);
  let session = '';
  const desktop = async (method: string, route: string, body?: unknown, token = TOKEN, as = session): Promise<Reply> => {
    const res = await fetch(`http://127.0.0.1:${backend.port}/api/v1${route}`, {
      method,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, 'x-session': as },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };
  const login = async (username: string, password: string) =>
    (await desktop('POST', '/auth/login', { username, password })).body.token as string;
  if (!fresh) session = copied ? template.session : await login(owner.username, owner.password);
  return { ...backend, close, desktop, login, lanPort, session };
}
/** A signed-in user with this role. */
export async function addUser(b: Backend, role: Role, password = 'password-123') {
  const r = await b.desktop('POST', '/users', { username: role, displayName: role, password, role });
  const session = await b.login(role, password);
  const as = (method: string, route: string, body?: unknown) => b.desktop(method, route, body, TOKEN, session);
  return { id: r.body.id as string, as };
}
export type Backend = Awaited<ReturnType<typeof start>>;

export async function pair(b: Backend) {
  await b.desktop('PUT', '/lan', { enabled: true });
  const qr = (await b.desktop('POST', '/pairing/offer')).body;
  const link = { port: qr.port as number, fingerprint: qr.fingerprint as string };
  const ticket = (await pinned(link, 'POST', '/pairing/request', { nonce: qr.nonce, deviceName: 'Phone' })).body;
  const redeem = () => pinned(link, 'POST', '/pairing/redeem', ticket);
  return { qr, link, ticket, redeem };
}
export async function paired(b: Backend) {
  const p = await pair(b);
  await b.desktop('POST', `/pairing/${p.ticket.requestId}/approve`);
  const { token, deviceId } = (await p.redeem()).body;
  const device = { ...p.link, token: token as string };
  const signIn = async (who = owner) =>
    (await pinned(device, 'POST', '/auth/login', { username: who.username, password: who.password })).body.token as string;
  return { ...p, deviceId: deviceId as string, device, signIn, phone: { ...device, session: await signIn() } };
}
