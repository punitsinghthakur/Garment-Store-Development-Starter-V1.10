import { Capacitor, registerPlugin } from '@capacitor/core';
import { API_PREFIX, type PairingQr } from '@garment/contracts';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
/** Who is signed in. Kept only until the app closes; the server binds it to this device. */
export const userSession = {
  get: () => sessionStorage.getItem('session') ?? '',
  set: (token: string) => sessionStorage.setItem('session', token),
  clear: () => sessionStorage.removeItem('session'),
};
export interface Connection {
  serverId: string;
  hosts: string[];
  port: number;
  fingerprint: string;
}
export interface Platform {
  kind: 'desktop' | 'android';
  request(method: string, path: string, body?: unknown): Promise<unknown>;
}

function unwrap(status: number, text: string): unknown {
  let data: unknown;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    throw new ApiError(status, 'Unexpected answer from server');
  }
  if (status >= 400) {
    throw new ApiError(status, (data as { message?: string } | null)?.message ?? `Error ${status}`);
  }
  return data;
}

const desktop: Platform = {
  kind: 'desktop',
  async request(method, path, body) {
    const res = await fetch(API_PREFIX + path, {
      method,
      headers: {
        'x-session': userSession.get(),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return unwrap(res.status, await res.text());
  },
};

/**
 * Native Android side. A WebView cannot pin a local certificate, so all traffic goes through this
 * plugin, which accepts only the pinned certificate. It also keeps the token: JavaScript never reads it.
 */
interface LanLinkPlugin {
  probe(o: { host: string; port: number }): Promise<{ fingerprint: string }>;
  request(o: {
    host: string;
    port: number;
    fingerprint: string;
    method: string;
    path: string;
    body?: string;
    auth: boolean;
    session: string;
  }): Promise<{ status: number; body: string }>;
  redeem(o: Connection & { requestId: string; secret: string }): Promise<{ state: string }>;
  connection(): Promise<{ connection?: Connection }>;
  forget(): Promise<void>;
  discover(o: { timeoutMs: number }): Promise<{ services: { id: string; host: string; port: number }[] }>;
}
const lanLink = registerPlugin<LanLinkPlugin>('LanLink');

/** Tries each known address, then discovery. Only a failure to connect moves on to the next one. */
async function reach(conn: Connection, method: string, path: string, body?: unknown, auth = false) {
  const call = (host: string, port: number) =>
    lanLink.request({
      host,
      port,
      fingerprint: conn.fingerprint,
      method,
      path: API_PREFIX + path,
      body: body === undefined ? undefined : JSON.stringify(body),
      auth,
      session: auth ? userSession.get() : '',
    });
  let last: unknown;
  for (const host of conn.hosts) {
    try {
      const r = await call(host, conn.port);
      return unwrap(r.status, r.body);
    } catch (e) {
      if (e instanceof ApiError) throw e;
      last = e;
    }
  }
  const { services } = await lanLink.discover({ timeoutMs: 3000 });
  for (const s of services.filter((x) => x.id === conn.serverId && !conn.hosts.includes(x.host))) {
    try {
      const r = await call(s.host, s.port);
      conn.hosts = [s.host, ...conn.hosts].slice(0, 5);
      return unwrap(r.status, r.body);
    } catch (e) {
      if (e instanceof ApiError) throw e;
      last = e;
    }
  }
  throw last;
}

let current: Connection | null = null;
export const android = {
  kind: 'android' as const,
  async request(method: string, path: string, body?: unknown) {
    if (!current) throw new ApiError(401, 'Not paired');
    return reach(current, method, path, body, true);
  },
  async load() {
    current = (await lanLink.connection()).connection ?? null;
    return current;
  },
  probe: (host: string, port: number) => lanLink.probe({ host, port }),
  async identify(conn: Connection) {
    return ((await reach(conn, 'GET', '/health')) as { serverId: string }).serverId;
  },
  async startPairing(conn: Connection, nonce: string, deviceName: string) {
    return (await reach(conn, 'POST', '/pairing/request', { nonce, deviceName })) as {
      requestId: string;
      secret: string;
    };
  },
  async redeem(conn: Connection, ticket: { requestId: string; secret: string }) {
    const { state } = await lanLink.redeem({ ...conn, ...ticket });
    if (state === 'approved') current = conn;
    return state;
  },
  async forget() {
    await lanLink.forget();
    userSession.clear();
    current = null;
  },
};

export const platform: Platform = Capacitor.getPlatform() === 'android' ? android : desktop;
export const fromQr = (q: PairingQr): Connection => ({
  serverId: q.serverId,
  hosts: q.hosts,
  port: q.port,
  fingerprint: q.fingerprint,
});
