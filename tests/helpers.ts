import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import type { TLSSocket } from 'node:tls';
import { afterEach } from 'vitest';

const cleanups: (() => unknown)[] = [];
export const onCleanup = (fn: () => unknown) => void cleanups.unshift(fn);
afterEach(async () => {
  for (const fn of cleanups.splice(0)) await fn();
});

export function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'garment-test-'));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return dir;
}

export interface Reply {
  status: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any;
}

/** Same trust rule as the Android plugin: no CA check, exact certificate pin, checked before sending. */
export function pinned(
  o: { port: number; fingerprint: string; token?: string; session?: string; host?: string },
  method: string,
  route: string,
  body?: unknown,
): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = https.request({
      host: o.host ?? '127.0.0.1',
      port: o.port,
      path: `/api/v1${route}`,
      method,
      agent: false,
      rejectUnauthorized: false,
      headers: {
        'content-type': 'application/json',
        ...(o.token ? { authorization: `Bearer ${o.token}` } : {}),
        ...(o.session ? { 'x-session': o.session } : {}),
      },
    });
    req.on('error', reject);
    req.on('socket', (s) =>
      s.once('secureConnect', () => {
        const got = (s as TLSSocket).getPeerCertificate().fingerprint256.replaceAll(':', '').toLowerCase();
        if (got !== o.fingerprint) return void req.destroy(new Error('PIN_MISMATCH'));
        req.end(body === undefined ? undefined : JSON.stringify(body));
      }),
    );
    req.on('response', (res) => {
      let text = '';
      res.on('data', (d) => (text += d));
      res.on('end', () => resolve({ status: res.statusCode!, body: JSON.parse(text) }));
    });
  });
}
