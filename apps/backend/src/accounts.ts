import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import type { z } from 'zod';
import {
  PERMISSIONS,
  PROFIT_SURFACES,
  isAdministrator,
  profitSettingsSchema,
  type AuditEntry,
  type LoginResult,
  type RecoveryCodeResult,
  type Permission,
  type ProfitSettings,
  type ProfitSurface,
  type Role,
  type SessionInfo,
  type StoreProfile,
  type StoreProfileInput,
  type UserInfo,
  type createUserSchema,
  type recoverSchema,
  type setupSchema,
  type updateUserSchema,
} from '@garment/contracts';
import type { Store } from './store';

const now = () => new Date().toISOString();
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

const COST = { N: 2 ** 15, r: 8, p: 1 };
const derive = (secret: string, salt: Buffer, { N, r, p } = COST) =>
  new Promise<Buffer>((resolve, reject) =>
    scrypt(secret.normalize('NFKC'), salt, 32, { N, r, p, maxmem: 256 * N * r }, (e, key) =>
      e ? reject(e) : resolve(key),
    ),
  );
export async function hashSecret(secret: string) {
  const salt = randomBytes(16);
  const key = await derive(secret, salt);
  return ['scrypt', COST.N, COST.r, COST.p, salt.toString('base64'), key.toString('base64')].join('$');
}
export async function verifySecret(secret: string, stored: string) {
  const [, N, r, p, salt, key] = stored.split('$');
  const got = await derive(secret, Buffer.from(salt, 'base64'), { N: +N, r: +r, p: +p });
  return timingSafeEqual(got, Buffer.from(key, 'base64'));
}

// 32 symbols, no 0/O/1/I. The code is random and long, so a plain hash is enough to store it.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newRecoveryCode() {
  const code = [...randomBytes(20)].map((b) => ALPHABET[b & 31]).join('');
  return { hash: sha(code), shown: code.match(/.{4}/g)!.join('-') };
}

const SESSION_MS = 12 * 3600_000; // one working day
const MAX_FAILURES = 5;
const LOCK_MS = 5 * 60_000;
const USER = `SELECT id, username, display_name AS displayName, role, active, pin_hash IS NOT NULL AS hasPin, recovery_hash IS NOT NULL AS hasRecoveryCode FROM users`;
type UserRow = Omit<UserInfo, 'active' | 'hasPin' | 'hasRecoveryCode'> & {
  active: number;
  hasPin: number;
  hasRecoveryCode: number;
};
const toUser = (r: UserRow): UserInfo => ({ ...r, active: !!r.active, hasPin: !!r.hasPin, hasRecoveryCode: !!r.hasRecoveryCode });

const PROFIT_DEFAULT: ProfitSettings = {
  enabled: false,
  surfaces: { dashboard: false, reports: true, product: false, notifications: false },
  roles: [],
};
const PROFILE_COLUMNS: Record<keyof StoreProfileInput, string> = {
  name: 'name',
  address: 'address',
  phone: 'phone',
  email: 'email',
  gstRegistered: 'gst_registered',
  gstin: 'gstin',
  businessType: 'business_type',
  fyStartMonth: 'fy_start_month',
  language: 'language',
  invoicePrefix: 'invoice_prefix',
  receiptPrinter: 'receipt_printer',
  logo: 'logo',
};
const COLUMNS = Object.entries(PROFILE_COLUMNS) as [keyof StoreProfileInput, string][];
const cell = (v: string | number | boolean) => (typeof v === 'boolean' ? Number(v) : v);

/** Store profile, users, sessions, permissions and profit visibility. */
export class AccountService {
  private unknownUserHash: Promise<string> | null = null;

  constructor(
    private readonly store: Store,
    private readonly clock: () => number = Date.now,
  ) {}
  private get db() {
    return this.store.db;
  }

  // ---- setup and store profile ----
  get setupNeeded(): boolean {
    return this.db.prepare('SELECT count(*) FROM users').pluck().get() === 0;
  }
  async setup({ store, owner }: z.infer<typeof setupSchema>): Promise<RecoveryCodeResult> {
    if (!this.setupNeeded) throw new ConflictException('This store is already set up');
    checkPicture(store.logo);
    const [password, pin] = await Promise.all([hashSecret(owner.password), hashSecret(owner.pin)]);
    const recovery = newRecoveryCode();
    this.db.transaction(() => {
      if (!this.setupNeeded) throw new ConflictException('This store is already set up');
      const storeId = randomUUID();
      this.db
        .prepare(
          `INSERT INTO stores (id, created_at, updated_at, ${COLUMNS.map(([, c]) => c).join(', ')})
           VALUES (?, ?, ?, ${COLUMNS.map(() => '?').join(', ')})`,
        )
        .run(storeId, now(), now(), ...COLUMNS.map(([k]) => cell(store[k])));
      const id = this.insertUser({ ...owner, role: 'owner' }, password, pin, storeId);
      this.db.prepare('UPDATE users SET recovery_hash = ? WHERE id = ?').run(recovery.hash, id);
      this.store.audit(`user:${id}`, 'store.setup', store.name);
    })();
    this.store.bump();
    return { recoveryCode: recovery.shown };
  }
  profile(): StoreProfile {
    const row = this.db
      .prepare(
        `SELECT ${COLUMNS.map(([k, c]) => `${c} AS ${k}`).join(', ')}, currency, timezone, version FROM stores`,
      )
      .get() as (Omit<StoreProfile, 'gstRegistered'> & { gstRegistered: number }) | undefined;
    if (!row) throw new NotFoundException('Store is not set up');
    return { ...row, gstRegistered: !!row.gstRegistered };
  }
  updateProfile(profile: StoreProfileInput, version: number, actor: string): StoreProfile {
    checkPicture(profile.logo);
    const before = this.profile();
    const r = this.db
      .prepare(
        `UPDATE stores SET ${COLUMNS.map(([, c]) => `${c} = ?`).join(', ')}, version = version + 1, updated_at = ? WHERE version = ?`,
      )
      .run(...COLUMNS.map(([k]) => cell(profile[k])), now(), version);
    if (r.changes === 0) throw new ConflictException('Settings were changed by someone else; reload first');
    const changed = COLUMNS.map(([k]) => k).filter((k) => before[k] !== profile[k]);
    this.store.audit(actor, 'store.update', changed.join(', '));
    this.store.bump();
    return this.profile();
  }

  // ---- sessions ----
  async login(username: string, password: string, channel: string): Promise<LoginResult> {
    // Per channel, so wrong guesses on a phone cannot lock the owner out of the PC.
    const row = await this.checked(`${channel}|${username}`, async () => {
      const user = this.db
        .prepare('SELECT id, password_hash AS hash FROM users WHERE username = ? AND active = 1')
        .get(username) as { id: string; hash: string } | undefined;
      // Unknown names cost the same time as known ones.
      const hash = user?.hash ?? (await (this.unknownUserHash ??= hashSecret(randomUUID())));
      const ok = await verifySecret(password, hash);
      return ok && user ? user : null;
    });
    if (!row) {
      // An unknown name may be a password typed in the wrong box, so it is not written down.
      const known = this.db.prepare('SELECT 1 FROM users WHERE username = ?').get(username);
      this.store.audit(channel, 'login.failed', known ? username : 'unknown user');
      throw new UnauthorizedException('Wrong user name or password');
    }
    // The account may have changed while the password was being checked.
    if (!this.passwordUnchanged(row.id, row.hash)) throw new UnauthorizedException('Wrong user name or password');
    const token = randomBytes(32).toString('base64url');
    const expires = this.clock() + SESSION_MS;
    this.db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(this.clock());
    this.db
      .prepare('INSERT INTO sessions (id, user_id, token_hash, channel, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(randomUUID(), row.id, sha(token), channel, now(), expires);
    this.store.audit(`user:${row.id}`, 'login', channel);
    return { token, expiresAt: new Date(expires).toISOString() };
  }
  /** The signed-in user, only on the channel (this PC or that phone) where they signed in. */
  userOf(token: string | undefined, channel: string): UserInfo | null {
    if (!token) return null;
    const row = this.db
      .prepare(
        `${USER} WHERE active = 1 AND id = (SELECT user_id FROM sessions
           WHERE token_hash = ? AND channel = ? AND expires_at > ?)`,
      )
      .get(sha(token), channel, this.clock()) as UserRow | undefined;
    return row ? toUser(row) : null;
  }
  logout(token: string, actor: string) {
    this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha(token));
    this.store.audit(actor, 'logout');
  }
  info(user: UserInfo | null): SessionInfo {
    const settings = this.profitSettings();
    return {
      setupNeeded: this.setupNeeded,
      user,
      permissions: user ? this.permissionsOf(user.role) : [],
      profit: Object.fromEntries(
        PROFIT_SURFACES.map((s) => [s, !!user && canSeeProfit(settings, s, user.role)]),
      ) as Record<ProfitSurface, boolean>,
    };
  }
  /** Asks for the password again before something sensitive. */
  async reauthenticate(user: UserInfo, password: string) {
    const hash = this.db.prepare('SELECT password_hash FROM users WHERE id = ?').pluck().get(user.id) as string;
    const ok = await this.checked(`reauth|${user.id}`, async () => (await verifySecret(password, hash)) || null);
    if (!ok) throw new ForbiddenException('Wrong password');
    if (!this.passwordUnchanged(user.id, hash)) throw new ForbiddenException('Wrong password');
  }
  /** The separate dealer PIN, typed again for every reveal. */
  async checkPin(user: UserInfo, pin: string) {
    const hash = this.db.prepare('SELECT pin_hash FROM users WHERE id = ?').pluck().get(user.id) as string | null;
    if (!hash) throw new ForbiddenException('Set a dealer PIN in My account first');
    const ok = await this.checked(`pin|${user.id}`, async () => (await verifySecret(pin, hash)) || null);
    if (!ok) {
      this.store.audit(`user:${user.id}`, 'pin.failed');
      throw new ForbiddenException('Wrong PIN');
    }
  }
  private passwordUnchanged(id: string, hash: string) {
    return !!this.db
      .prepare('SELECT 1 FROM users WHERE id = ? AND password_hash = ? AND active = 1')
      .get(id, hash);
  }
  /** Counts the attempt before checking, so parallel guesses cannot slip past the limit. */
  private async checked<T>(key: string, check: () => Promise<T | null>): Promise<T | null> {
    this.db.transaction(() => {
      const t = this.clock();
      this.db.prepare('DELETE FROM login_failures WHERE locked_until < ?').run(t);
      const count = (this.db.prepare('SELECT count FROM login_failures WHERE key = ?').pluck().get(key) ?? 0) as number;
      if (count >= MAX_FAILURES) throw new HttpException('Too many wrong attempts; wait 5 minutes', 429);
      this.db
        .prepare(
          `INSERT INTO login_failures VALUES (?, 1, ?)
           ON CONFLICT(key) DO UPDATE SET count = count + 1, locked_until = excluded.locked_until`,
        )
        .run(key, t + LOCK_MS);
    })();
    const result = await check();
    if (result) this.db.prepare('DELETE FROM login_failures WHERE key = ?').run(key);
    return result;
  }

  // ---- own credentials ----
  async changePassword(user: UserInfo, current: string, next: string, keepToken: string) {
    await this.reauthenticate(user, current);
    this.db
      .prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?')
      .run(await hashSecret(next), now(), user.id);
    this.db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?').run(user.id, sha(keepToken));
    this.store.audit(`user:${user.id}`, 'password.change');
  }
  async setPin(user: UserInfo, current: string, pin: string) {
    if (!isAdministrator(user.role)) throw new ForbiddenException('Only owner and admin have a dealer PIN');
    await this.reauthenticate(user, current);
    const r = this.db
      .prepare(`UPDATE users SET pin_hash = ?, updated_at = ? WHERE id = ? AND role IN ('owner','admin')`)
      .run(await hashSecret(pin), now(), user.id);
    if (r.changes === 0) throw new ForbiddenException('Only owner and admin have a dealer PIN');
    this.store.audit(`user:${user.id}`, 'pin.change');
    this.store.bump();
  }

  /** Replaces the old code, for example when the paper is lost. */
  async renewRecoveryCode(user: UserInfo, current: string): Promise<RecoveryCodeResult> {
    if (user.role !== 'owner') throw new ForbiddenException('Only an owner has a recovery code');
    await this.reauthenticate(user, current);
    const recovery = newRecoveryCode();
    const r = this.db
      .prepare(`UPDATE users SET recovery_hash = ?, updated_at = ? WHERE id = ? AND role = 'owner'`)
      .run(recovery.hash, now(), user.id);
    if (r.changes === 0) throw new ForbiddenException('Only an owner has a recovery code');
    this.store.audit(`user:${user.id}`, 'recovery.renew');
    this.store.bump();
    return { recoveryCode: recovery.shown };
  }
  /** Forgotten owner password. The code works once: success replaces it with a new one. */
  async recover(input: z.infer<typeof recoverSchema>, channel: string): Promise<RecoveryCodeResult> {
    const next = await hashSecret(input.newPassword);
    const recovery = newRecoveryCode();
    const id = await this.checked(`recover|${input.username}`, async () =>
      this.db.transaction(() => {
        const user = this.db
          .prepare(
            `SELECT id FROM users WHERE username = ? AND recovery_hash = ? AND role = 'owner' AND active = 1`,
          )
          .pluck()
          .get(input.username, sha(input.code)) as string | undefined;
        if (!user) return null;
        this.db
          .prepare('UPDATE users SET password_hash = ?, recovery_hash = ?, updated_at = ? WHERE id = ?')
          .run(next, recovery.hash, now(), user);
        this.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user);
        this.db
          .prepare('DELETE FROM login_failures WHERE key IN (?, ?)')
          .run(`${channel}|${input.username}`, `reauth|${user}`);
        this.store.audit(`user:${user}`, 'password.recover');
        return user;
      })(),
    );
    if (!id) {
      this.store.audit(channel, 'recovery.failed');
      throw new ForbiddenException('Wrong user name or recovery code');
    }
    return { recoveryCode: recovery.shown };
  }

  // ---- users ----
  users(): UserInfo[] {
    return (this.db.prepare(`${USER} ORDER BY active DESC, username`).all() as UserRow[]).map(toUser);
  }
  private user(id: string): UserInfo {
    const row = this.db.prepare(`${USER} WHERE id = ?`).get(id) as UserRow | undefined;
    if (!row) throw new NotFoundException('User not found');
    return toUser(row);
  }
  /** Otherwise a user manager could promote themselves or take over the owner's account. */
  private requireAuthority(by: UserInfo, ...roles: (Role | undefined)[]) {
    if (by.role === 'owner') return;
    if (roles.some((r) => r && isAdministrator(r))) {
      throw new ForbiddenException('Only the owner can manage owner and admin accounts');
    }
  }
  async createUser(input: z.infer<typeof createUserSchema>, by: UserInfo): Promise<UserInfo> {
    this.requireAuthority(by, input.role);
    const hash = await hashSecret(input.password);
    return this.db.transaction(() => {
      if (this.db.prepare('SELECT 1 FROM users WHERE username = ?').get(input.username)) {
        throw new ConflictException('This user name is taken');
      }
      const storeId = this.db.prepare('SELECT id FROM stores').pluck().get() as string;
      const id = this.insertUser(input, hash, null, storeId);
      this.store.audit(`user:${by.id}`, 'user.create', `${input.username} (${input.role})`);
      this.store.bump();
      return this.user(id);
    })();
  }
  private insertUser(
    u: { username: string; displayName: string; role: Role },
    hash: string,
    pin: string | null,
    storeId: string,
  ) {
    const id = randomUUID();
    this.db
      .prepare(
        `INSERT INTO users (id, store_id, username, display_name, role, password_hash, pin_hash, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, storeId, u.username, u.displayName, u.role, hash, pin, now(), now());
    return id;
  }
  updateUser(id: string, change: z.infer<typeof updateUserSchema>, by: UserInfo): UserInfo {
    return this.db.transaction(() => {
      const target = this.user(id);
      this.requireAuthority(by, target.role, change.role);
      const next = { ...target, ...JSON.parse(JSON.stringify(change)) } as UserInfo;
      // Nobody can lower themselves, so an active owner always remains.
      if (id === by.id && (next.role !== target.role || !next.active)) {
        throw new BadRequestException('You cannot change your own role or disable yourself');
      }
      this.db
        .prepare(
          `UPDATE users SET display_name = ?, role = ?, active = ?, updated_at = ?,
             pin_hash = CASE WHEN ? THEN pin_hash ELSE NULL END,
             recovery_hash = CASE WHEN ? THEN recovery_hash ELSE NULL END WHERE id = ?`,
        )
        .run(next.displayName, next.role, Number(next.active), now(), Number(isAdministrator(next.role)), Number(next.role === 'owner'), id);
      if (!next.active) this.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
      this.store.audit(
        `user:${by.id}`,
        'user.update',
        `${target.username}: ${target.role}→${next.role}, active ${target.active}→${next.active}`,
      );
      this.store.bump();
      return this.user(id);
    })();
  }
  async resetPassword(id: string, password: string, by: UserInfo) {
    if (id === by.id) throw new BadRequestException('Use "change password" for your own account');
    this.requireAuthority(by, this.user(id).role);
    const hash = await hashSecret(password);
    this.db.transaction(() => {
      const target = this.user(id);
      this.requireAuthority(by, target.role);
      this.db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(hash, now(), id);
      this.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
      this.store.audit(`user:${by.id}`, 'password.reset', target.username);
    })();
  }

  // ---- permissions and privacy ----
  permissionsOf(role: Role): Permission[] {
    if (role === 'owner') return [...PERMISSIONS];
    const granted = this.db
      .prepare('SELECT permission FROM role_permissions WHERE role = ?')
      .pluck()
      .all(role) as string[];
    return PERMISSIONS.filter((p) => granted.includes(p));
  }
  roles(): Record<string, Permission[]> {
    return Object.fromEntries(
      (['admin', 'manager', 'cashier', 'accountant', 'staff'] as const).map((r) => [r, this.permissionsOf(r)]),
    );
  }
  setPermissions(role: string, permissions: Permission[], actor: string) {
    if (!(role in this.roles())) throw new BadRequestException('This role cannot be changed');
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM role_permissions WHERE role = ?').run(role);
      const add = this.db.prepare('INSERT INTO role_permissions VALUES (?, ?)');
      for (const p of new Set(permissions)) add.run(role, p);
      this.store.audit(actor, 'role.permissions', `${role}: ${permissions.join(', ')}`);
    })();
    this.store.bump();
  }
  profitSettings(): ProfitSettings {
    const saved = this.store.setting('profit');
    return saved ? profitSettingsSchema.parse(JSON.parse(saved)) : PROFIT_DEFAULT;
  }
  setProfitSettings(value: ProfitSettings, actor: string) {
    this.db.transaction(() => {
      this.store.setSetting('profit', JSON.stringify(value));
      this.store.audit(actor, 'privacy.profit', JSON.stringify(value));
    })();
    this.store.bump();
  }

  audit(before = Number.MAX_SAFE_INTEGER): AuditEntry[] {
    return this.db
      .prepare(
        `SELECT a.id, a.at, coalesce(u.username, a.actor) AS actor, a.action, a.detail
         FROM audit_logs a LEFT JOIN users u ON a.actor = 'user:' || u.id
         WHERE a.id < ? ORDER BY a.id DESC LIMIT 50`,
      )
      .all(before) as AuditEntry[];
  }
}

/** The single rule for every screen, report, export and notification that contains profit. */
export function canSeeProfit(settings: ProfitSettings, surface: ProfitSurface, role: Role): boolean {
  return (
    settings.enabled &&
    settings.surfaces[surface] &&
    (isAdministrator(role) || (settings.roles as Role[]).includes(role))
  );
}

export function checkPicture(logo: string) {
  if (!logo) return;
  const bytes = Buffer.from(logo.slice(logo.indexOf(',') + 1), 'base64');
  const magic = logo.startsWith('data:image/png') ? '89504e470d0a1a0a' : 'ffd8ff';
  if (!bytes.toString('hex', 0, 8).startsWith(magic)) throw new BadRequestException('This is not a valid picture');
}
