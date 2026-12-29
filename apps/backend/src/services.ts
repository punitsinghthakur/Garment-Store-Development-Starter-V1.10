import { ConflictException, HttpException, NotFoundException } from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type {
  CreateSample,
  DeviceInfo,
  PrintDispatch,
  PrintJob,
  PrintState,
  SampleRecord,
} from '@garment/contracts';
import type { Store } from './store';

const now = () => new Date().toISOString();
const hash = (s: string) => createHash('sha256').update(s).digest('hex');

const SAMPLE = 'SELECT id, code, name, quantity, source, created_at AS createdAt FROM sample_records';

export class SampleService {
  constructor(private readonly store: Store) {}

  list(): SampleRecord[] {
    return this.store.db
      .prepare(`${SAMPLE} ORDER BY created_at DESC, id LIMIT 100`)
      .all() as SampleRecord[];
  }
  get(id: string): SampleRecord {
    const row = this.store.db.prepare(`${SAMPLE} WHERE id = ?`).get(id) as SampleRecord | undefined;
    if (!row) throw new NotFoundException('Sample not found');
    return row;
  }
  byCode(code: string): SampleRecord {
    const row = this.store.db.prepare(`${SAMPLE} WHERE code = ?`).get(code) as
      | SampleRecord
      | undefined;
    if (!row) throw new NotFoundException('Unknown barcode');
    return row;
  }
  /** Same requestId returns the committed record, so a retry never creates a second one. */
  create(input: CreateSample, source: string, actor = source): SampleRecord {
    return this.store.db.transaction(() => {
      const existing = this.store.db
        .prepare(`${SAMPLE} WHERE request_id = ?`)
        .get(input.requestId) as SampleRecord | undefined;
      if (existing) {
        if (existing.name !== input.name || existing.quantity !== input.quantity) {
          throw new ConflictException('requestId was already used for different data');
        }
        return existing;
      }
      const id = randomUUID();
      const code = `GS${randomBytes(5).toString('hex').toUpperCase()}`;
      this.store.db
        .prepare('INSERT INTO sample_records VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(id, code, input.requestId, input.name, input.quantity, source, now());
      this.store.audit(actor, 'sample.create', id);
      this.store.bump();
      return this.get(id);
    })();
  }
}

const JOB = `SELECT id, sample_id AS sampleId, printer, status, attempts, error, created_at AS createdAt FROM print_jobs`;
const PRINT_TIMEOUT_MS = 60_000;

export class PrintService {
  printers: string[] = [];
  /** Set by the host process that owns real printers. */
  dispatch: ((job: PrintDispatch) => void) | null = null;
  private readonly timers = new Map<string, NodeJS.Timeout>();

  constructor(
    private readonly store: Store,
    private readonly samples: SampleService,
    private readonly timeoutMs = PRINT_TIMEOUT_MS,
  ) {}

  list(): PrintJob[] {
    return this.store.db
      .prepare(`${JOB} ORDER BY created_at DESC, id LIMIT 50`)
      .all() as PrintJob[];
  }
  get(id: string): PrintJob {
    const job = this.store.db.prepare(`${JOB} WHERE id = ?`).get(id) as PrintJob | undefined;
    if (!job) throw new NotFoundException('Print job not found');
    return job;
  }
  create(input: { requestId: string; sampleId: string; printer: string }, actor: string): PrintJob {
    const existing = this.store.db
      .prepare('SELECT id FROM print_jobs WHERE request_id = ?')
      .pluck()
      .get(input.requestId) as string | undefined;
    if (existing) return this.get(existing);
    this.samples.get(input.sampleId);
    if (!this.printers.includes(input.printer)) throw new NotFoundException('Unknown printer');
    const id = randomUUID();
    this.store.db
      .prepare(
        `INSERT INTO print_jobs (id, request_id, sample_id, printer, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'queued', ?, ?)`,
      )
      .run(id, input.requestId, input.sampleId, input.printer, now(), now());
    this.store.audit(actor, 'print.create', id);
    this.send(id);
    return this.get(id);
  }
  retry(id: string, confirmDuplicate: boolean, actor: string): PrintJob {
    const job = this.get(id);
    if (job.status === 'queued' || job.status === 'printing') {
      throw new ConflictException('Job is still in progress');
    }
    if (job.status !== 'failed' && !confirmDuplicate) {
      throw new ConflictException('This job may already be on paper; confirm a duplicate print');
    }
    this.store.db
      .prepare(
        `UPDATE print_jobs SET status = 'queued', attempts = attempts + 1, error = NULL, updated_at = ? WHERE id = ?`,
      )
      .run(now(), id);
    this.store.audit(actor, 'print.retry', id);
    this.send(id);
    return this.get(id);
  }
  private send(id: string) {
    if (!this.dispatch) return this.store.bump(); // stays queued until a host attaches
    this.set(id, 'printing', null);
    const job = this.get(id);
    this.timers.set(
      id,
      setTimeout(() => this.result(id, job.attempts, 'unknown', 'No answer from printer'), this.timeoutMs),
    );
    this.dispatch({
      jobId: id,
      attempt: job.attempts,
      printer: job.printer,
      sample: this.samples.get(job.sampleId),
    });
  }
  /** `attempt` stops a late answer for an old attempt from overwriting the current one. */
  result(id: string, attempt: number, status: 'accepted' | 'failed' | 'unknown', error: string | null) {
    const job = this.get(id);
    if (job.attempts !== attempt || job.status !== 'printing') return;
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    this.set(id, status, error);
  }
  private set(id: string, status: PrintState, error: string | null) {
    this.store.db
      .prepare('UPDATE print_jobs SET status = ?, error = ?, updated_at = ? WHERE id = ?')
      .run(status, error, now(), id);
    this.store.bump();
  }
  /** After a restart: an interrupted print is uncertain; a job never sent is safe to send. */
  attach(printers: string[], dispatch: (job: PrintDispatch) => void) {
    this.printers = printers;
    this.dispatch = dispatch;
    this.store.db
      .prepare(
        `UPDATE print_jobs SET status = 'unknown', error = 'Application stopped while printing', updated_at = ? WHERE status = 'printing'`,
      )
      .run(now());
    const queued = this.store.db
      .prepare(`SELECT id FROM print_jobs WHERE status = 'queued' ORDER BY created_at`)
      .pluck()
      .all() as string[];
    for (const id of queued) this.send(id);
  }
  stop() {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
  }
}

interface Pending {
  id: string;
  deviceName: string;
  address: string;
  secretHash: string;
  expiresAt: number;
  state: 'pending' | 'approved' | 'rejected';
}
const OFFER_MS = 5 * 60_000;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 symbols, no 0/O/1/I

export class PairingService {
  private offer: { nonceHash: string; expiresAt: number } | null = null;
  private readonly pending = new Map<string, Pending>();
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly store: Store,
    private readonly clock: () => number = Date.now,
  ) {}

  createOffer(): { nonce: string; expiresAt: string } {
    const nonce = [...randomBytes(12)].map((b) => ALPHABET[b & 31]).join('');
    const expiresAt = this.clock() + OFFER_MS;
    this.offer = { nonceHash: hash(nonce), expiresAt };
    return { nonce, expiresAt: new Date(expiresAt).toISOString() };
  }
  cancelAll() {
    this.offer = null;
    this.pending.clear();
  }
  request(nonce: string, deviceName: string, address: string): { requestId: string; secret: string } {
    this.limit(address);
    if (!this.offer || this.offer.expiresAt < this.clock() || this.offer.nonceHash !== hash(nonce)) {
      throw new HttpException('Pairing code is invalid or expired', 403);
    }
    this.offer = null; // one use
    const id = randomUUID();
    const secret = randomBytes(32).toString('base64url');
    this.pending.set(id, {
      id,
      deviceName,
      address,
      secretHash: hash(secret),
      expiresAt: this.clock() + OFFER_MS,
      state: 'pending',
    });
    this.store.audit(`lan:${address}`, 'pairing.request', deviceName);
    this.store.bump();
    return { requestId: id, secret };
  }
  listPending() {
    this.prune();
    return [...this.pending.values()]
      .filter((p) => p.state === 'pending')
      .map(({ id, deviceName, address }) => ({ id, deviceName, address }));
  }
  decide(id: string, approve: boolean, actor: string) {
    this.prune();
    const p = this.pending.get(id);
    if (!p || p.state !== 'pending') throw new NotFoundException('Pairing request not found');
    p.state = approve ? 'approved' : 'rejected';
    this.store.audit(actor, approve ? 'pairing.approve' : 'pairing.reject', p.deviceName);
    this.store.bump();
  }
  /** Hands the token out exactly once; only its hash is stored. */
  redeem(id: string, secret: string, address: string) {
    this.limit(`redeem:${address}`, 120);
    this.prune();
    const p = this.pending.get(id);
    if (!p || p.secretHash !== hash(secret)) {
      throw new HttpException('Pairing request is invalid or expired', 403);
    }
    if (p.state === 'pending') return { state: 'pending' as const };
    this.pending.delete(id);
    if (p.state === 'rejected') return { state: 'rejected' as const };
    const token = randomBytes(32).toString('base64url');
    const deviceId = randomUUID();
    this.store.db
      .prepare('INSERT INTO paired_devices (id, name, token_hash, created_at) VALUES (?, ?, ?, ?)')
      .run(deviceId, p.deviceName, hash(token), now());
    this.store.bump();
    return { state: 'approved' as const, deviceId, token };
  }
  authenticate(token: string): string | null {
    const id = this.store.db
      .prepare('SELECT id FROM paired_devices WHERE token_hash = ? AND revoked_at IS NULL')
      .pluck()
      .get(hash(token)) as string | undefined;
    if (!id) return null;
    this.store.db.prepare('UPDATE paired_devices SET last_seen_at = ? WHERE id = ?').run(now(), id);
    return id;
  }
  devices(): DeviceInfo[] {
    return this.store.db
      .prepare(
        `SELECT id, name, created_at AS createdAt, last_seen_at AS lastSeenAt, revoked_at AS revokedAt
         FROM paired_devices ORDER BY created_at DESC`,
      )
      .all() as DeviceInfo[];
  }
  revoke(id: string, actor: string) {
    const r = this.store.db
      .prepare('UPDATE paired_devices SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL')
      .run(now(), id);
    if (r.changes === 0) throw new NotFoundException('Device not found');
    this.store.db.prepare('DELETE FROM sessions WHERE channel = ?').run(`device:${id}`);
    this.store.audit(actor, 'device.revoke', id);
    this.store.bump();
  }
  private prune() {
    for (const [id, p] of this.pending) if (p.expiresAt < this.clock()) this.pending.delete(id);
  }
  private limit(key: string, max = 10) {
    const t = this.clock();
    for (const [k, times] of this.hits) if ((times.at(-1) ?? 0) < t - 60_000) this.hits.delete(k);
    const recent = (this.hits.get(key) ?? []).filter((x) => x > t - 60_000);
    if (recent.length >= max) throw new HttpException('Too many attempts; wait a minute', 429);
    recent.push(t);
    this.hits.set(key, recent);
  }
}
