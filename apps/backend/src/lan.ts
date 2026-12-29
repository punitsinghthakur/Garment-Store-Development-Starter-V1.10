import { Bonjour } from 'bonjour-service';
import { X509Certificate } from 'node:crypto';
import fs from 'node:fs';
import type { RequestListener } from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { generate } from 'selfsigned';
import { MDNS_TYPE, type LanStatus } from '@garment/contracts';

const privateNets = new net.BlockList();
privateNets.addSubnet('10.0.0.0', 8);
privateNets.addSubnet('172.16.0.0', 12);
privateNets.addSubnet('192.168.0.0', 16);
export const isPrivateIPv4 = (ip: string) => net.isIPv4(ip) && privateNets.check(ip);

export const privateAddresses = () =>
  Object.values(os.networkInterfaces())
    .flatMap((list) => list ?? [])
    .filter((a) => a.family === 'IPv4' && !a.internal && isPrivateIPv4(a.address))
    .map((a) => a.address)
    .sort();

/** The certificate is the server's lasting identity; phones pin its SHA-256. */
export async function loadIdentity(dataDir: string) {
  const file = path.join(dataDir, 'tls-identity.json');
  if (!fs.existsSync(file)) {
    const notAfterDate = new Date();
    notAfterDate.setFullYear(notAfterDate.getFullYear() + 10);
    const made = await generate([{ name: 'commonName', value: 'Garment Store Local Server' }], {
      keySize: 2048,
      algorithm: 'sha256',
      notAfterDate,
    });
    const partial = `${file}.partial`;
    fs.writeFileSync(partial, JSON.stringify({ key: made.private, cert: made.cert }), { mode: 0o600 });
    fs.renameSync(partial, file);
  }
  const { key, cert } = JSON.parse(fs.readFileSync(file, 'utf8')) as { key: string; cert: string };
  const fingerprint = new X509Certificate(cert).fingerprint256.replaceAll(':', '').toLowerCase();
  return { key, cert, fingerprint };
}

/** HTTPS listeners bound to private addresses only, never to 0.0.0.0. */
export class LanServer {
  private servers = new Map<string, https.Server>();
  private bonjour: Bonjour | null = null;
  private watcher: NodeJS.Timeout | null = null;
  private enabled = false;
  private error: string | null = null;
  private queue: Promise<void> = Promise.resolve();

  constructor(
    private readonly identity: { key: string; cert: string; fingerprint: string },
    private readonly handler: RequestListener,
    private readonly port: number,
    private readonly serverId: string,
    private readonly addresses: () => string[] = privateAddresses,
  ) {}

  status(): LanStatus {
    return {
      enabled: this.enabled,
      hosts: [...this.servers.keys()],
      port: this.port,
      fingerprint: this.identity.fingerprint,
      error: this.error,
    };
  }
  async enable() {
    this.enabled = true;
    await this.sync();
    // Router DHCP may give the PC a new address while the app is running.
    this.watcher ??= setInterval(() => void this.sync(), 10_000);
  }
  async disable() {
    this.enabled = false;
    if (this.watcher) clearInterval(this.watcher);
    this.watcher = null;
    await this.sync();
  }
  sync(): Promise<void> {
    this.queue = this.queue.then(() => this.apply());
    return this.queue;
  }
  private async apply() {
    const wanted = this.enabled ? this.addresses() : [];
    const before = [...this.servers.keys()].join();
    this.error = this.enabled && wanted.length === 0 ? 'No private network address found' : null;
    for (const [host, server] of this.servers) {
      if (wanted.includes(host)) continue;
      this.servers.delete(host);
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
    }
    for (const host of wanted) {
      if (this.servers.has(host)) continue;
      const server = https.createServer(
        { key: this.identity.key, cert: this.identity.cert, minVersion: 'TLSv1.2' },
        this.handler,
      );
      server.on('secureConnection', (s) => {
        if (!isPrivateIPv4(s.remoteAddress ?? '') && !s.remoteAddress?.startsWith('127.')) s.destroy();
      });
      try {
        await new Promise<void>((resolve, reject) => {
          server.once('error', reject);
          server.listen(this.port, host, resolve);
        });
        this.servers.set(host, server);
      } catch (e) {
        this.error = `${host}:${this.port} ${(e as Error).message}`;
      }
    }
    if ([...this.servers.keys()].join() !== before) await this.advertise();
  }
  private async advertise() {
    const old = this.bonjour;
    this.bonjour = null;
    if (old) await new Promise<void>((r) => old.unpublishAll(() => { old.destroy(); r(); }));
    if (this.servers.size === 0) return;
    this.bonjour = new Bonjour(undefined, (e: Error) => {
      this.error = `Discovery: ${e.message}`;
    });
    // The id is only a hint for finding the PC; trust comes from the pinned certificate.
    this.bonjour.publish({
      name: `Garment Store ${this.serverId.slice(0, 8)}`,
      type: MDNS_TYPE,
      port: this.port,
      txt: { id: this.serverId },
    });
  }
}
