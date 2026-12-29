import 'reflect-metadata';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  Inject,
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
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import http, { type IncomingMessage, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { TLSSocket } from 'node:tls';
import type { z } from 'zod';
import {
  DEFAULT_LAN_PORT,
  createPrintJobSchema,
  createSampleSchema,
  lanSchema,
  pairingRedeemSchema,
  pairingRequestSchema,
  retryPrintSchema,
  type PairingQr,
  type Status,
} from '@garment/contracts';
import { LanServer, loadIdentity } from './lan';
import { PairingService, PrintService, SampleService } from './services';
import { Store } from './store';

type Access = 'public' | 'device' | 'desktop';
const Allow = (access: Access) => SetMetadata('access', access);
type Req = IncomingMessage & { actor: string };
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

/** Default deny: a route without @Allow is desktop only. */
@Injectable()
class AccessGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(PairingService) private readonly pairing: PairingService,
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
      req.actor = 'desktop';
      return true;
    }
    const device = this.pairing.authenticate(token);
    if (!device) throw new UnauthorizedException();
    if (access !== 'device') throw new ForbiddenException('Only available on the shop PC');
    req.actor = `device:${device}`;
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
  ) {}

  @Allow('public') @Get('health')
  health() {
    this.store.db.prepare('SELECT 1').get();
    return { status: 'ok', serverId: this.store.setting('server_id') };
  }
  @Allow('device') @Get('status')
  status(@Req() req: Req): Status {
    return {
      serverId: this.store.setting('server_id')!,
      bootId: this.store.bootId,
      revision: this.store.revision,
      schemaVersion: this.store.schemaVersion,
      ...(req.actor === 'desktop' ? { dataDir: this.store.dataDir } : {}),
    };
  }

  @Allow('device') @Get('samples')
  listSamples() {
    return this.samples.list();
  }
  @Allow('device') @Post('samples')
  createSample(@Body(new Zod(createSampleSchema)) body: z.infer<typeof createSampleSchema>, @Req() req: Req) {
    return this.samples.create(body, req.actor);
  }
  @Allow('device') @Get('barcodes/:code')
  barcode(@Param('code') code: string) {
    return this.samples.byCode(code);
  }

  @Allow('device') @Get('printers')
  printers() {
    return this.prints.printers;
  }
  @Allow('device') @Get('print-jobs')
  jobs() {
    return this.prints.list();
  }
  @Allow('device') @Get('print-jobs/:id')
  job(@Param('id') id: string) {
    return this.prints.get(id);
  }
  @Allow('device') @Post('print-jobs')
  print(@Body(new Zod(createPrintJobSchema)) body: z.infer<typeof createPrintJobSchema>, @Req() req: Req) {
    return this.prints.create(body, req.actor);
  }
  @Allow('device') @Post('print-jobs/:id/retry')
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

  // Everything below is desktop only (guard default).
  @Get('lan')
  lanStatus() {
    return this.lan.status();
  }
  @Put('lan')
  async setLan(@Body(new Zod(lanSchema)) body: z.infer<typeof lanSchema>) {
    if (body.enabled) await this.lan.enable();
    else {
      this.pairing.cancelAll();
      await this.lan.disable();
    }
    this.store.setSetting('lan_enabled', String(body.enabled));
    this.store.audit('desktop', body.enabled ? 'lan.enable' : 'lan.disable');
    return this.lan.status();
  }
  @Post('pairing/offer')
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
  @Get('pairing/pending')
  pending() {
    return this.pairing.listPending();
  }
  @Post('pairing/:id/approve')
  approve(@Param('id') id: string) {
    this.pairing.decide(id, true);
    return { ok: true };
  }
  @Post('pairing/:id/reject')
  reject(@Param('id') id: string) {
    this.pairing.decide(id, false);
    return { ok: true };
  }
  @Get('devices')
  devices() {
    return this.pairing.devices();
  }
  @Delete('devices/:id')
  revoke(@Param('id') id: string) {
    this.pairing.revoke(id);
    return { ok: true };
  }
  @Get('backups')
  backups() {
    return this.store.listBackups();
  }
  @Post('backups')
  backup() {
    return this.store.backup('manual');
  }
  @Post('backups/:name/restore')
  async restore(@Param('name') name: string) {
    if (!this.store.listBackups().some((b) => b.name === name)) {
      throw new BadRequestException('Unknown backup');
    }
    const serverId = this.store.setting('server_id')!;
    await this.store.restore(name);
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
    let handler: RequestListener = (_req, res) => void res.writeHead(503).end();
    const lan = new LanServer(
      await loadIdentity(options.dataDir),
      (req, res) => handler(req, res),
      options.lanPort ?? DEFAULT_LAN_PORT,
      store.setting('server_id')!,
      options.lanAddresses,
    );
    const app = await NestFactory.create(
      AppModule.with([
        [Store, store],
        [SampleService, samples],
        [PrintService, prints],
        [PairingService, pairing],
        [LanServer, lan],
        [DESKTOP_TOKEN, options.desktopToken],
      ]),
      { logger: ['error', 'warn'], abortOnError: false },
    );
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
