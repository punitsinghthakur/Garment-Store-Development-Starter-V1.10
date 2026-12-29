import 'reflect-metadata';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  HttpException,
  Inject,
  Patch,
  Query,
  ParseIntPipe,
  Injectable,
  Module,
  Param,
  Post,
  Put,
  Req,
  ServiceUnavailableException,
  SetMetadata,
  UnauthorizedException,
  type CanActivate,
  type DynamicModule,
  type ExecutionContext,
  type PipeTransform,
} from '@nestjs/common';
import { NestFactory, Reflector, APP_GUARD } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import http, { type IncomingMessage, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { TLSSocket } from 'node:tls';
import type { z } from 'zod';
import {
  DEFAULT_LAN_PORT,
  changePasswordSchema,
  createUserSchema,
  loginSchema,
  profitSettingsSchema,
  reauthSchema,
  recoverSchema,
  resetPasswordSchema,
  rolePermissionsSchema,
  setPinSchema,
  setupSchema,
  updateStoreSchema,
  updateUserSchema,
  createPrintJobSchema,
  createSampleSchema,
  lanSchema,
  pairingRedeemSchema,
  pairingRequestSchema,
  retryPrintSchema,
  type PairingQr,
  type Permission,
  type UserInfo,
  type Status,
} from '@garment/contracts';
import { AccountService } from './accounts';
import { LanServer, loadIdentity } from './lan';
import { PairingService, PrintService, SampleService } from './services';
import { Store } from './store';

type Access = 'public' | 'device' | 'desktop';
const Allow = (access: Access) => SetMetadata('access', access);
/** 'anyone': no sign-in. 'signed-in': any user. 'owner': owner only. Otherwise the named permission. */
type Need = 'anyone' | 'signed-in' | 'owner' | Permission;
const Needs = (need: Need) => SetMetadata('need', need);
/** `channel` is this PC or one paired phone; `user` is the person signed in on it. */
type Req = IncomingMessage & { channel: string; user: UserInfo; actor: string; sessionToken: string };
const isLan = (req: IncomingMessage) => (req.socket as TLSSocket).encrypted === true;

class Zod<T extends z.ZodType> implements PipeTransform {
  constructor(private readonly schema: T) {}
  transform(value: unknown): z.infer<T> {
    const r = this.schema.safeParse(value ?? {});
    if (!r.success) {
      throw new BadRequestException(
        r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
      );
    }
    return r.data;
  }
}

const DESKTOP_TOKEN = Symbol('desktop token');

/**
 * Two locks: the device must be known, then the person must be allowed.
 * Default deny: without @Allow a route is desktop only, without @Needs it is owner only.
 */
@Injectable()
class AccessGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(PairingService) private readonly pairing: PairingService,
    @Inject(AccountService) private readonly accounts: AccountService,
    @Inject(Store) private readonly store: Store,
    @Inject(DESKTOP_TOKEN) private readonly desktopToken: string,
  ) {}
  canActivate(ctx: ExecutionContext): boolean {
    if (this.store.maintenance) throw new ServiceUnavailableException('Restore in progress');
    const access = this.reflector.get<Access | undefined>('access', ctx.getHandler()) ?? 'desktop';
    const req = ctx.switchToHttp().getRequest<Req>();
    if (access === 'public') return true;
    const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
    if (!token) throw new UnauthorizedException();
    if (!isLan(req)) {
      const digest = (s: string) => createHash('sha256').update(s).digest();
      if (!timingSafeEqual(digest(token), digest(this.desktopToken))) throw new UnauthorizedException();
      req.channel = 'desktop';
    } else {
      const device = this.pairing.authenticate(token);
      if (!device) throw new UnauthorizedException('This device is not paired');
      if (access !== 'device') throw new ForbiddenException('Only available on the shop PC');
      req.channel = `device:${device}`;
    }
    const need = this.reflector.get<Need | undefined>('need', ctx.getHandler()) ?? 'owner';
    req.sessionToken = String(req.headers['x-session'] ?? '');
    const user = this.accounts.userOf(req.sessionToken, req.channel);
    req.actor = user ? `user:${user.id}` : req.channel;
    if (user) req.user = user;
    if (need === 'anyone') return true;
    if (!user) throw new HttpException({ message: 'Please sign in', code: 'SIGN_IN' }, 401);
    if (need === 'signed-in' || user.role === 'owner') return true;
    if (need === 'owner' || !this.accounts.permissionsOf(user.role).includes(need)) {
      throw new ForbiddenException('You do not have permission for this');
    }
    return true;
  }
}

@Controller()
class ApiController {
  constructor(
    @Inject(Store) private readonly store: Store,
    @Inject(SampleService) private readonly samples: SampleService,
    @Inject(PrintService) private readonly prints: PrintService,
    @Inject(PairingService) private readonly pairing: PairingService,
    @Inject(LanServer) private readonly lan: LanServer,
    @Inject(AccountService) private readonly accounts: AccountService,
  ) {}

  @Allow('device') @Needs('anyone') @Get('session')
  session(@Req() req: Req) {
    return this.accounts.info(req.user ?? null);
  }
  @Needs('anyone') @Post('setup')
  async setup(@Body(new Zod(setupSchema)) body: z.infer<typeof setupSchema>, @Req() req: Req) {
    const recovery = await this.accounts.setup(body);
    const login = await this.accounts.login(body.owner.username, body.owner.password, req.channel);
    return { ...login, ...recovery };
  }
  /** Only at the shop PC, never from a phone. */
  @Needs('anyone') @HttpCode(200) @Post('auth/recover')
  async recover(@Body(new Zod(recoverSchema)) b: z.infer<typeof recoverSchema>, @Req() req: Req) {
    const recovery = await this.accounts.recover(b, req.channel);
    const login = await this.accounts.login(b.username, b.newPassword, req.channel);
    return { ...login, ...recovery };
  }
  @Needs('owner') @HttpCode(200) @Post('auth/recovery-code')
  renewRecoveryCode(@Body(new Zod(reauthSchema)) b: z.infer<typeof reauthSchema>, @Req() req: Req) {
    return this.accounts.renewRecoveryCode(req.user, b.currentPassword);
  }
  @Allow('device') @Needs('anyone') @HttpCode(200) @Post('auth/login')
  login(@Body(new Zod(loginSchema)) body: z.infer<typeof loginSchema>, @Req() req: Req) {
    return this.accounts.login(body.username, body.password, req.channel);
  }
  @Allow('device') @Needs('signed-in') @HttpCode(200) @Post('auth/logout')
  logout(@Req() req: Req) {
    this.accounts.logout(req.sessionToken, req.actor);
    return { ok: true };
  }
  @Allow('device') @Needs('signed-in') @Put('auth/password')
  async password(@Body(new Zod(changePasswordSchema)) b: z.infer<typeof changePasswordSchema>, @Req() req: Req) {
    await this.accounts.changePassword(req.user, b.currentPassword, b.newPassword, req.sessionToken);
    return { ok: true };
  }
  @Needs('signed-in') @Put('auth/admin-pin')
  async pin(@Body(new Zod(setPinSchema)) b: z.infer<typeof setPinSchema>, @Req() req: Req) {
    await this.accounts.setPin(req.user, b.currentPassword, b.pin);
    return { ok: true };
  }

  @Allow('device') @Needs('signed-in') @Get('store')
  profile() {
    return this.accounts.profile();
  }
  @Needs('store.manage') @Put('store')
  updateProfile(@Body(new Zod(updateStoreSchema)) b: z.infer<typeof updateStoreSchema>, @Req() req: Req) {
    return this.accounts.updateProfile(b.profile, b.version, req.actor);
  }
  @Needs('users.manage') @Get('users')
  users() {
    return this.accounts.users();
  }
  @Needs('users.manage') @Post('users')
  createUser(@Body(new Zod(createUserSchema)) b: z.infer<typeof createUserSchema>, @Req() req: Req) {
    return this.accounts.createUser(b, req.user);
  }
  @Needs('users.manage') @Patch('users/:id')
  updateUser(@Param('id') id: string, @Body(new Zod(updateUserSchema)) b: z.infer<typeof updateUserSchema>, @Req() req: Req) {
    return this.accounts.updateUser(id, b, req.user);
  }
  @Needs('users.manage') @Put('users/:id/password')
  async resetPassword(@Param('id') id: string, @Body(new Zod(resetPasswordSchema)) b: z.infer<typeof resetPasswordSchema>, @Req() req: Req) {
    await this.accounts.resetPassword(id, b.password, req.user);
    return { ok: true };
  }
  @Needs('owner') @Get('roles')
  roles() {
    return this.accounts.roles();
  }
  @Needs('owner') @Put('roles/:role')
  setRole(@Param('role') role: string, @Body(new Zod(rolePermissionsSchema)) b: z.infer<typeof rolePermissionsSchema>, @Req() req: Req) {
    this.accounts.setPermissions(role, b.permissions, req.actor);
    return this.accounts.roles();
  }
  @Needs('owner') @Get('settings/profit')
  profit() {
    return this.accounts.profitSettings();
  }
  @Needs('owner') @Put('settings/profit')
  setProfit(@Body(new Zod(profitSettingsSchema)) b: z.infer<typeof profitSettingsSchema>, @Req() req: Req) {
    this.accounts.setProfitSettings(b, req.actor);
    return this.accounts.profitSettings();
  }
  @Needs('audit.view') @Get('audit')
  audit(@Query('before', new ParseIntPipe({ optional: true })) before?: number) {
    return this.accounts.audit(before);
  }

  @Allow('public') @Get('health')
  health() {
    this.store.db.prepare('SELECT 1').get();
    return { status: 'ok', serverId: this.store.setting('server_id') };
  }
  @Allow('device') @Needs('signed-in') @Get('status')
  status(@Req() req: Req): Status {
    return {
      serverId: this.store.setting('server_id')!,
      bootId: this.store.bootId,
      revision: this.store.revision,
      schemaVersion: this.store.schemaVersion,
      ...(req.channel === 'desktop' ? { dataDir: this.store.dataDir } : {}),
    };
  }

  @Allow('device') @Needs('sales.bill') @Get('samples')
  listSamples() {
    return this.samples.list();
  }
  @Allow('device') @Needs('sales.bill') @Post('samples')
  createSample(@Body(new Zod(createSampleSchema)) body: z.infer<typeof createSampleSchema>, @Req() req: Req) {
    return this.samples.create(body, req.channel, req.actor);
  }
  @Allow('device') @Needs('sales.bill') @Get('barcodes/:code')
  barcode(@Param('code') code: string) {
    return this.samples.byCode(code);
  }

  @Allow('device') @Needs('sales.bill') @Get('printers')
  printers() {
    return this.prints.printers;
  }
  @Allow('device') @Needs('sales.bill') @Get('print-jobs')
  jobs() {
    return this.prints.list();
  }
  @Allow('device') @Needs('sales.bill') @Get('print-jobs/:id')
  job(@Param('id') id: string) {
    return this.prints.get(id);
  }
  @Allow('device') @Needs('sales.bill') @Post('print-jobs')
  print(@Body(new Zod(createPrintJobSchema)) body: z.infer<typeof createPrintJobSchema>, @Req() req: Req) {
    return this.prints.create(body, req.actor);
  }
  @Allow('device') @Needs('sales.bill') @Post('print-jobs/:id/retry')
  retry(
    @Param('id') id: string,
    @Body(new Zod(retryPrintSchema)) body: z.infer<typeof retryPrintSchema>,
    @Req() req: Req,
  ) {
    return this.prints.retry(id, body.confirmDuplicate, req.actor);
  }

  @Allow('public') @HttpCode(200) @Post('pairing/request')
  pairRequest(
    @Body(new Zod(pairingRequestSchema)) body: z.infer<typeof pairingRequestSchema>,
    @Req() req: Req,
  ) {
    if (!isLan(req)) throw new ForbiddenException();
    return this.pairing.request(body.nonce, body.deviceName, req.socket.remoteAddress ?? '');
  }
  @Allow('public') @HttpCode(200) @Post('pairing/redeem')
  pairRedeem(
    @Body(new Zod(pairingRedeemSchema)) body: z.infer<typeof pairingRedeemSchema>,
    @Req() req: Req,
  ) {
    if (!isLan(req)) throw new ForbiddenException();
    return this.pairing.redeem(body.requestId, body.secret, req.socket.remoteAddress ?? '');
  }

  // Everything below is desktop only (no @Allow).
  @Needs('devices.manage') @Get('lan')
  lanStatus() {
    return this.lan.status();
  }
  @Needs('devices.manage') @Put('lan')
  async setLan(@Body(new Zod(lanSchema)) body: z.infer<typeof lanSchema>, @Req() req: Req) {
    if (body.enabled) await this.lan.enable();
    else {
      this.pairing.cancelAll();
      await this.lan.disable();
    }
    this.store.setSetting('lan_enabled', String(body.enabled));
    this.store.audit(req.actor, body.enabled ? 'lan.enable' : 'lan.disable');
    return this.lan.status();
  }
  @Needs('devices.manage') @Post('pairing/offer')
  offer(): PairingQr {
    const lan = this.lan.status();
    if (lan.hosts.length === 0) throw new BadRequestException(lan.error ?? 'Turn on LAN sharing first');
    return {
      v: 1,
      serverId: this.store.setting('server_id')!,
      hosts: lan.hosts,
      port: lan.port,
      fingerprint: lan.fingerprint,
      ...this.pairing.createOffer(),
    };
  }
  @Needs('devices.manage') @Get('pairing/pending')
  pending() {
    return this.pairing.listPending();
  }
  @Needs('devices.manage') @Post('pairing/:id/approve')
  approve(@Param('id') id: string, @Req() req: Req) {
    this.pairing.decide(id, true, req.actor);
    return { ok: true };
  }
  @Needs('devices.manage') @Post('pairing/:id/reject')
  reject(@Param('id') id: string, @Req() req: Req) {
    this.pairing.decide(id, false, req.actor);
    return { ok: true };
  }
  @Needs('devices.manage') @Get('devices')
  devices() {
    return this.pairing.devices();
  }
  @Needs('devices.manage') @Delete('devices/:id')
  revoke(@Param('id') id: string, @Req() req: Req) {
    this.pairing.revoke(id, req.actor);
    return { ok: true };
  }
  @Needs('backup.manage') @Get('backups')
  backups() {
    return this.store.listBackups();
  }
  @Needs('backup.manage') @Post('backups')
  backup() {
    return this.store.backup('manual');
  }
  @Needs('owner') @Post('backups/:name/restore')
  async restore(@Param('name') name: string, @Body(new Zod(reauthSchema)) body: z.infer<typeof reauthSchema>, @Req() req: Req) {
    await this.accounts.reauthenticate(req.user, body.currentPassword);
    if (!this.store.listBackups().some((b) => b.name === name)) {
      throw new BadRequestException('Unknown backup');
    }
    const serverId = this.store.setting('server_id')!;
    await this.store.restore(name, req.actor);
    this.store.setSetting('server_id', serverId); // identity follows this PC, not the backup
    return { ok: true };
  }
}

@Module({})
class AppModule {
  static with(values: [unknown, unknown][]): DynamicModule {
    return {
      module: AppModule,
      controllers: [ApiController],
      providers: [
        ...values.map(([provide, useValue]) => ({ provide: provide as symbol, useValue })),
        { provide: APP_GUARD, useClass: AccessGuard },
      ],
    };
  }
}

export interface BackendOptions {
  dataDir: string;
  desktopToken: string;
  lanPort?: number;
  /** Test seam: which addresses LAN mode binds. */
  lanAddresses?: () => string[];
}

export async function startBackend(options: BackendOptions) {
  const store = await Store.open(options.dataDir);
  try {
    if (!store.setting('server_id')) store.setSetting('server_id', randomUUID());
    const samples = new SampleService(store);
    const prints = new PrintService(store, samples);
    const pairing = new PairingService(store);
    const accounts = new AccountService(store);
    let handler: RequestListener = (_req, res) => void res.writeHead(503).end();
    const lan = new LanServer(
      await loadIdentity(options.dataDir),
      (req, res) => handler(req, res),
      options.lanPort ?? DEFAULT_LAN_PORT,
      store.setting('server_id')!,
      options.lanAddresses,
    );
    const app = await NestFactory.create<NestExpressApplication>(
      AppModule.with([
        [Store, store],
        [SampleService, samples],
        [PrintService, prints],
        [PairingService, pairing],
        [AccountService, accounts],
        [LanServer, lan],
        [DESKTOP_TOKEN, options.desktopToken],
      ]),
      { logger: ['error', 'warn'], abortOnError: false },
    );
    app.useBodyParser('json', { limit: '600kb' }); // room for the shop logo
    app.setGlobalPrefix('api/v1');
    await app.init();
    handler = app.getHttpAdapter().getInstance() as RequestListener;

    const local = http.createServer(handler);
    await new Promise<void>((resolve, reject) => {
      local.once('error', reject);
      local.listen(0, '127.0.0.1', resolve);
    });
    if (store.setting('lan_enabled') === 'true') await lan.enable();
    return {
      port: (local.address() as AddressInfo).port,
      store,
      prints,
      lan,
      async close() {
        await lan.disable();
        local.closeAllConnections();
        await new Promise((r) => local.close(r));
        prints.stop();
        await app.close();
        store.close();
      },
    };
  } catch (error) {
    store.close();
    throw error;
  }
}
