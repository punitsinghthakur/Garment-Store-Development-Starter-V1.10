import { confirmSale } from './sales';
import { addOpening,voidOpening,collect,createCustomer,customerDetails,listCustomers,updateCustomer } from './customers';
import { openingSchema,voidOpeningSchema,collectSchema,createCustomerSchema,customerQuery,updateCustomerSchema } from '@garment/contracts';
import { discardHeld,holdSale,listHeld,readHeld } from './held-sales';
import { discardHeldSchema,holdSchema,saleSchema,salePrintSchema,saleQuery } from '@garment/contracts';
import { moveStock } from './stock-transfers';
import { readCount,recordCount } from './physical-counts';
import { changeReminder, runStockReminders, readStockAlerts } from './stock-alerts';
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
  ParseIntPipe, ParseUUIDPipe,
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
  isAdministrator,
  supplierQuerySchema,
  payInvoiceSchema, linkInvoiceSchema, confirmPurchaseSchema, orderSchema, orderActionSchema,
  transferSchema, physicalCountSchema, bulkRulesSchema, reminderTimeSchema, snoozeSchema, alertQuerySchema, stockQuerySchema, inventoryQuerySchema, stockRuleSchema,
  createSupplierSchema,
  updateSupplierSchema,
  addBarcodeSchema,
  addVariantsSchema,
  createProductSchema,
  dealerPinSchema,
  importCommitSchema,
  importSchema,
  photoSchema,
  productQuerySchema,
  galleryQuerySchema,
  renameTermSchema,
  updatePriceSchema,
  updateProductSchema,
  updateVariantSchema,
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
import { CatalogService, type Viewer } from './catalog';
import { SupplierService } from './suppliers';
import { PurchaseService } from './purchases';
import { LanServer, loadIdentity } from './lan';
import { PairingService, PrintService, SampleService } from './services';
import { Store } from './store';

type Access = 'public' | 'device' | 'desktop';
const Allow = (access: Access) => SetMetadata('access', access);
/** 'anyone': no sign-in. 'signed-in': any user. 'owner': owner only. Otherwise any one of the named permissions. */
type Need = 'anyone' | 'signed-in' | 'owner' | Permission[];
const Needs = (...need: ['anyone' | 'signed-in' | 'owner'] | Permission[]) =>
  SetMetadata('need', need[0] === 'anyone' || need[0] === 'signed-in' || need[0] === 'owner' ? need[0] : need);
const READ_CATALOG: Permission[] = ['sales.bill', 'stock.view', 'catalog.manage', 'price.manage'];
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
    const granted = this.accounts.permissionsOf(user.role);
    if (need === 'owner' || !need.some((p) => granted.includes(p))) {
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
    @Inject(CatalogService) private readonly catalog: CatalogService,
    @Inject(SupplierService) private readonly suppliers: SupplierService,
    @Inject(PurchaseService) private readonly purchases: PurchaseService,
  ) {}
  private viewer(req: Req): Viewer {
    const granted = this.accounts.permissionsOf(req.user.role);
    return { actor: req.actor, can: (p) => granted.includes(p) };
  }

  // Full dealer master is administrative-only; later purchase screens may use a distinct minimal DTO.
  private dealerAdmin(req: Req) {
    if (!isAdministrator(req.user.role)) throw new ForbiddenException('You do not have permission for this');
  }
  @Allow('device') @Needs('purchases.manage') @Get('suppliers')
  supplierList(@Query(new Zod(supplierQuerySchema)) q: z.infer<typeof supplierQuerySchema>, @Req() req: Req) {
    this.dealerAdmin(req);
    return this.suppliers.search(q, req.user.id);
  }
  @Allow('device') @Needs('purchases.manage') @Get('suppliers/:id')
  supplier(@Param('id') id: string, @Req() req: Req) {
    this.dealerAdmin(req);
    return this.suppliers.get(id, req.user.id);
  }
  @Allow('device') @Needs('purchases.manage') @Post('suppliers')
  createSupplier(@Body(new Zod(createSupplierSchema)) input: z.infer<typeof createSupplierSchema>, @Req() req: Req) {
    this.dealerAdmin(req);
    return this.suppliers.create(input, req.user.id, req.actor);
  }
  @Allow('device') @Needs('purchases.manage') @Put('suppliers/:id')
  updateSupplier(@Param('id') id: string, @Body(new Zod(updateSupplierSchema)) input: z.infer<typeof updateSupplierSchema>, @Req() req: Req) {
    this.dealerAdmin(req);
    return this.suppliers.update(id, input, req.user.id, req.actor);
  }

  @Allow('device') @Needs('stock.view','stock.manage') @Get('stock-alerts')
  stockAlerts(@Query(new Zod(alertQuerySchema)) query:z.infer<typeof alertQuerySchema>, @Req() req:Req) {
    return readStockAlerts(this.store,req.user.id,query.page,!!query.closed);
  }
  @Allow('device') @Needs('stock.view','stock.manage') @Get('inventory')
  inventory(@Query(new Zod(inventoryQuerySchema)) q: z.infer<typeof inventoryQuerySchema>, @Req() req: Req) {
    return this.purchases.stock(q, req.user.id);
  }
  @Allow('device') @Needs('stock.manage') @Put('stock-alerts/time')
  reminderTime(@Body(new Zod(reminderTimeSchema)) b:z.infer<typeof reminderTimeSchema>, @Req() req:Req) {
    return changeReminder(this.store,this.purchases.storeId(req.user.id),req.actor,b.version,{time:b.time});
  }
  @Allow('device') @Needs('stock.manage') @Put('stock-alerts/:id/snooze')
  snooze(@Param('id',ParseIntPipe) id:number,@Body(new Zod(snoozeSchema)) b:z.infer<typeof snoozeSchema>,@Req() req:Req) {
    return changeReminder(this.store,this.purchases.storeId(req.user.id),req.actor,b.version,{alertId:id,paused:b.paused});
  }
  @Allow('device') @Needs('stock.manage') @Put('inventory/category/:id')
  categoryRule(@Param('id') id:string,@Body(new Zod(stockRuleSchema)) input:z.infer<typeof stockRuleSchema>,@Req() req:Req) {
    return this.purchases.setCategory(id,input,req.user.id,req.actor);
  }
  @Allow('device') @Needs('sales.bill') @Get('sales')
  saleHistory(@Query(new Zod(saleQuery)) q:z.infer<typeof saleQuery>,@Req() req:Req) {
    return this.prints.history(this.purchases.storeId(req.user.id),isAdministrator(req.user.role)?null:req.actor,q.q,q.page,q.customer);
  }
  @Allow('device') @Needs('sales.bill','accounts.manage') @Get('customers')
  customerList(@Query(new Zod(customerQuery)) q:z.infer<typeof customerQuery>,@Req() req:Req) {
    return listCustomers(this.store,this.purchases.storeId(req.user.id),q);
  }
  @Allow('device') @Needs('sales.bill','accounts.manage') @Get('customers/:id')
  customer(@Param('id') id:string,@Query(new Zod(customerQuery.pick({page:true}))) q:{page:number},@Req() req:Req) {
    return customerDetails(this.store,this.purchases.storeId(req.user.id),id,q.page);
  }
  @Allow('device') @Needs('sales.bill','accounts.manage') @Post('customers')
  addCustomer(@Body(new Zod(createCustomerSchema)) b:z.infer<typeof createCustomerSchema>,@Req() req:Req) {
    return createCustomer(this.store,this.purchases.storeId(req.user.id),b,this.viewer(req).can('accounts.manage'),req.actor);
  }
  @Allow('device') @Needs('sales.bill','accounts.manage') @Put('customers/:id')
  editCustomer(@Param('id') id:string,@Body(new Zod(updateCustomerSchema)) b:z.infer<typeof updateCustomerSchema>,@Req() req:Req) {
    return updateCustomer(this.store,this.purchases.storeId(req.user.id),id,b,this.viewer(req).can('accounts.manage'),req.actor);
  }
  @Allow('device') @Needs('sales.bill','accounts.manage') @Post('customers/:id/payments')
  collectPayment(@Param('id') id:string,@Body(new Zod(collectSchema)) b:z.infer<typeof collectSchema>,@Req() req:Req) {
    return collect(this.store,this.purchases.storeId(req.user.id),id,b,req.actor);
  }
  @Allow('device') @Needs('accounts.manage') @Post('customers/:id/opening')
  openingBalance(@Param('id') id:string,@Body(new Zod(openingSchema)) b:z.infer<typeof openingSchema>,@Req() req:Req) {
    return addOpening(this.store,this.purchases.storeId(req.user.id),id,b,req.actor);
  }
  @Allow('device') @Needs('accounts.manage') @Post('customers/:id/opening/void')
  removeOpening(@Param('id') id:string,@Body(new Zod(voidOpeningSchema)) b:z.infer<typeof voidOpeningSchema>,@Req() req:Req) {
    return voidOpening(this.store,this.purchases.storeId(req.user.id),id,b,req.actor);
  }
  // Before sales/:id, which would otherwise take "held" for an ID.
  @Allow('device') @Needs('sales.bill') @Get('sales/held')
  heldBills(@Req() req:Req) {
    return listHeld(this.store,this.purchases.storeId(req.user.id),isAdministrator(req.user.role)?null:req.actor);
  }
  @Allow('device') @Needs('sales.bill') @Get('sales/held/:id')
  heldBill(@Param('id') id:string,@Req() req:Req) {
    return readHeld(this.store,this.purchases.storeId(req.user.id),isAdministrator(req.user.role)?null:req.actor,id);
  }
  @Allow('device') @Needs('sales.bill') @Put('sales/held/:id')
  hold(@Param('id',ParseUUIDPipe) id:string,@Body(new Zod(holdSchema)) input:z.infer<typeof holdSchema>,@Req() req:Req) {
    return holdSale(this.store,this.purchases.storeId(req.user.id),isAdministrator(req.user.role),id,input,req.actor);
  }
  @Allow('device') @Needs('sales.bill') @Post('sales/held/:id/discard')
  discardBill(@Param('id') id:string,@Body(new Zod(discardHeldSchema)) b:z.infer<typeof discardHeldSchema>,@Req() req:Req) {
    return discardHeld(this.store,this.purchases.storeId(req.user.id),isAdministrator(req.user.role),id,b.version,req.actor);
  }
  @Allow('device') @Needs('sales.bill') @Get('sales/:id')
  saleDetails(@Param('id') id:string,@Req() req:Req) {
    return this.prints.details(this.purchases.storeId(req.user.id),isAdministrator(req.user.role)?null:req.actor,id);
  }
  @Allow('device') @Needs('sales.bill') @Post('sales/:id/print')
  printSale(@Param('id') id:string,@Body(new Zod(salePrintSchema)) input:z.infer<typeof salePrintSchema>,@Req() req:Req) {
    return this.prints.printSale(this.purchases.storeId(req.user.id),req.actor,isAdministrator(req.user.role),id,input);
  }
  @Allow('device') @Needs('sales.bill') @Post('sales')
  sell(@Body(new Zod(saleSchema)) input:z.infer<typeof saleSchema>,@Req() req:Req) {
    return confirmSale(this.store,this.purchases.storeId(req.user.id),input,req.actor,req.channel,isAdministrator(req.user.role),
      {floor:this.viewer(req).can('price.manage'),cost:isAdministrator(req.user.role)&&this.viewer(req).can('price.manage')&&this.viewer(req).can('cost.view')});
  }

  @Allow('device') @Needs('stock.manage') @Post('inventory/:id/transfer')
  transfer(@Param('id') id:string,@Body(new Zod(transferSchema)) input:z.infer<typeof transferSchema>,@Req() req:Req) {
    return moveStock(this.store,this.purchases.storeId(req.user.id),id,input,req.actor);
  }
  @Allow('device') @Needs('stock.manage') @Get('inventory/:id/count')
  countSnapshot(@Param('id') id:string,@Req() req:Req) {
    return readCount(this.store,this.purchases.storeId(req.user.id),id);
  }
  @Allow('device') @Needs('stock.manage') @Post('inventory/:id/count')
  physicalCount(@Param('id') id:string,@Body(new Zod(physicalCountSchema)) input:z.infer<typeof physicalCountSchema>,@Req() req:Req) {
    return recordCount(this.store,this.purchases.storeId(req.user.id),id,input,req.actor,this.viewer(req).can('cost.view'));
  }
  @Allow('device') @Needs('stock.manage') @Put('inventory/rules')
  setRules(@Body(new Zod(bulkRulesSchema)) b:z.infer<typeof bulkRulesSchema>, @Req() req:Req) {
    return this.purchases.setRules(b,req.user.id,req.actor);
  }
  @Allow('device') @Needs('purchases.manage') @Get('inventory/:id/reorder')
  reorder(@Param('id') id:string,@Req() req:Req) {
    this.purchaseAdmin(req);
    if (!this.viewer(req).can('stock.view') && !this.viewer(req).can('stock.manage')) throw new ForbiddenException();
    return this.purchases.reorder(id,req.user.id);
  }
  @Allow('device') @Needs('stock.manage') @Put('inventory/:id/rule')
  setRule(@Param('id') id:string, @Body(new Zod(stockRuleSchema)) input:z.infer<typeof stockRuleSchema>, @Req() req:Req) {
    return this.purchases.setRule(id,input,req.user.id,req.actor);
  }
  private purchaseAdmin(req: Req) {
    this.dealerAdmin(req);
    if (!this.viewer(req).can('cost.view')) throw new ForbiddenException('Purchase cost access is required');
  }
  private paymentAdmin(req: Req) {
    this.purchaseAdmin(req);
    if (!this.viewer(req).can('accounts.manage')) throw new ForbiddenException();
  }
  @Allow('device') @Needs('purchases.manage') @Get('suppliers/:id/ledger')
  supplierLedger(@Param('id') id:string, @Query(new Zod(stockQuerySchema)) q:z.infer<typeof stockQuerySchema>, @Req() req:Req) {
    this.paymentAdmin(req);
    return this.purchases.ledger(id,q.page,req.user.id);
  }
  @Allow('device') @Needs('purchases.manage') @Post('purchases/:id/payments')
  payInvoice(@Param('id') id:string, @Body(new Zod(payInvoiceSchema)) b:z.infer<typeof payInvoiceSchema>, @Req() req:Req) {
    this.paymentAdmin(req);
    return this.purchases.pay(id,b,req.user.id,req.actor);
  }
  @Allow('device') @Needs('purchases.manage') @Get('purchase-orders')
  orders(@Query(new Zod(stockQuerySchema)) q: z.infer<typeof stockQuerySchema>, @Req() req: Req) {
    this.purchaseAdmin(req);
    return this.purchases.orders(q,req.user.id);
  }
  @Allow('device') @Needs('purchases.manage') @Post('purchase-orders')
  newOrder(@Body(new Zod(orderSchema)) b: z.infer<typeof orderSchema>, @Req() req: Req) {
    this.purchaseAdmin(req);
    return this.purchases.createOrder(b,req.user.id,req.actor);
  }
  @Allow('device') @Needs('purchases.manage') @Put('purchase-orders/:id')
  changeOrder(@Param('id') id: string, @Body(new Zod(orderActionSchema)) b: z.infer<typeof orderActionSchema>, @Req() req: Req) {
    this.purchaseAdmin(req);
    return this.purchases.changeOrder(id,b.state,req.user.id,req.actor);
  }
  @Allow('device') @Needs('purchases.manage') @Get('purchases')
  purchaseList(@Query(new Zod(stockQuerySchema)) q: z.infer<typeof stockQuerySchema>, @Req() req: Req) {
    this.purchaseAdmin(req);
    return this.purchases.list(q,req.user.id);
  }
  @Allow('device') @Needs('purchases.manage') @Get('purchases/:id/photo')
  invoicePhoto(@Param('id') id:string, @Req() req:Req) {
    this.purchaseAdmin(req);
    return this.purchases.photo(id,req.user.id,req.actor);
  }
  @Allow('device') @Needs('purchases.manage') @Get('purchases/:id')
  purchase(@Param('id') id: string, @Req() req: Req) {
    this.purchaseAdmin(req);
    return this.purchases.get(id,req.user.id);
  }
  @Allow('device') @Needs('purchases.manage') @Post('purchases/:id/invoice')
  linkInvoice(@Param('id') id:string, @Body(new Zod(linkInvoiceSchema)) b:z.infer<typeof linkInvoiceSchema>, @Req() req:Req) {
    this.purchaseAdmin(req);
    if (b.payment) this.paymentAdmin(req);
    return this.purchases.linkInvoice(id,b,req.user.id,req.actor);
  }
  @Allow('device') @Needs('purchases.manage') @Post('purchases')
  confirmPurchase(@Body(new Zod(confirmPurchaseSchema)) b: z.infer<typeof confirmPurchaseSchema>, @Req() req: Req) {
    this.purchaseAdmin(req);
    if (b.payment) this.paymentAdmin(req);
    return this.purchases.confirm(b,req.user.id,req.actor);
  }

  @Allow('device') @Needs(...READ_CATALOG) @Get('terms')
  terms() {
    return this.catalog.terms();
  }
  @Allow('device') @Needs('catalog.manage') @Patch('terms/:id')
  renameTerm(@Param('id') id: string, @Body(new Zod(renameTermSchema)) b: z.infer<typeof renameTermSchema>, @Req() req: Req) {
    this.catalog.renameTerm(id, b.name, req.actor);
    return { ok: true };
  }
  @Allow('device') @Needs(...READ_CATALOG) @Get('products')
  products(@Query(new Zod(productQuerySchema)) q: z.infer<typeof productQuerySchema>) {
    return this.catalog.search(q);
  }
  @Allow('device') @Needs(...READ_CATALOG) @Get('variants')
  variantRows(@Query(new Zod(productQuerySchema)) q: z.infer<typeof productQuerySchema>, @Req() req: Req) {
    return this.catalog.rows(q, this.viewer(req));
  }
  @Allow('device') @Needs('stock.view', 'stock.manage') @Get('variants/:id/movements')
  movements(@Param('id') id: string) {
    return this.catalog.movements(id);
  }
  @Allow('device') @Needs('purchases.manage') @HttpCode(200) @Post('variants/:id/dealers')
  async variantDealers(@Param('id') id: string, @Body(new Zod(dealerPinSchema)) b: z.infer<typeof dealerPinSchema>, @Req() req: Req) {
    this.dealerAdmin(req);
    await this.accounts.checkPin(req.user, b.pin);
    return this.catalog.dealersOf(id, req.actor);
  }
  @Allow('device') @Needs('purchases.manage') @HttpCode(200) @Post('products/:id/dealers')
  async productDealers(@Param('id') id: string, @Body(new Zod(dealerPinSchema)) b: z.infer<typeof dealerPinSchema>, @Req() req: Req) {
    this.dealerAdmin(req);
    await this.accounts.checkPin(req.user, b.pin);
    return this.catalog.sourcesOf(id, this.viewer(req));
  }
  @Allow('device') @Needs('stock.view', 'stock.manage') @Get('products/:id/stock')
  productStock(@Param('id') id: string) {
    return this.catalog.stockOf(id);
  }
  @Allow('device') @Needs(...READ_CATALOG) @Get('gallery')
  gallery(@Query(new Zod(galleryQuerySchema)) q: z.infer<typeof galleryQuerySchema>) {
    return this.catalog.gallery(q);
  }
  @Allow('device') @Needs(...READ_CATALOG) @Get('products/:id')
  product(@Param('id') id: string, @Req() req: Req) {
    return this.catalog.product(id, this.viewer(req));
  }
  @Allow('device') @Needs(...READ_CATALOG) @Get('products/:id/photo')
  photo(@Param('id') id: string) {
    return { photo: this.catalog.photo(id) };
  }
  @Allow('device') @Needs('catalog.manage') @Post('products')
  createProduct(@Body(new Zod(createProductSchema)) b: z.infer<typeof createProductSchema>, @Req() req: Req) {
    return this.catalog.create(b, this.viewer(req));
  }
  @Allow('device') @Needs('catalog.manage') @Put('products/:id')
  updateProduct(@Param('id') id: string, @Body(new Zod(updateProductSchema)) b: z.infer<typeof updateProductSchema>, @Req() req: Req) {
    return this.catalog.update(id, b, this.viewer(req));
  }
  @Allow('device') @Needs('catalog.manage') @Put('products/:id/photo')
  setPhoto(@Param('id') id: string, @Body(new Zod(photoSchema)) b: z.infer<typeof photoSchema>, @Req() req: Req) {
    this.catalog.setPhoto(id, b.photo, this.viewer(req));
    return { ok: true };
  }
  @Allow('device') @Needs('catalog.manage') @Post('products/:id/variants')
  addVariants(@Param('id') id: string, @Body(new Zod(addVariantsSchema)) b: z.infer<typeof addVariantsSchema>, @Req() req: Req) {
    return this.catalog.addVariants(id, b.variants, this.viewer(req));
  }
  @Allow('device') @Needs('catalog.manage') @Put('variants/:id')
  updateVariant(@Param('id') id: string, @Body(new Zod(updateVariantSchema)) b: z.infer<typeof updateVariantSchema>, @Req() req: Req) {
    return this.catalog.updateVariant(id, b, this.viewer(req));
  }
  @Allow('device') @Needs('price.manage') @Put('variants/:id/price')
  updatePrice(@Param('id') id: string, @Body(new Zod(updatePriceSchema)) b: z.infer<typeof updatePriceSchema>, @Req() req: Req) {
    return this.catalog.updatePrice(id, b.version, b.price, this.viewer(req));
  }
  @Allow('device') @Needs('price.manage') @Get('variants/:id/price-history')
  priceHistory(@Param('id') id: string, @Req() req: Req) {
    return this.catalog.priceHistory(id, this.viewer(req));
  }
  @Allow('device') @Needs('catalog.manage') @Post('variants/:id/barcodes')
  addBarcode(@Param('id') id: string, @Body(new Zod(addBarcodeSchema)) b: z.infer<typeof addBarcodeSchema>, @Req() req: Req) {
    return this.catalog.addBarcode(id, b.code, this.viewer(req));
  }
  @Allow('device') @Needs('catalog.manage') @Delete('barcodes/:code')
  removeBarcode(@Param('code') code: string, @Req() req: Req) {
    return this.catalog.removeBarcode(code, this.viewer(req));
  }
  @Allow('device') @Needs(...READ_CATALOG) @Get('barcodes/:code')
  scan(@Param('code') code: string) {
    return this.catalog.scan(code);
  }
  @Needs('catalog.manage') @HttpCode(200) @Post('imports/products/validate')
  validateImport(@Body(new Zod(importSchema)) b: z.infer<typeof importSchema>, @Req() req: Req) {
    return this.catalog.importCsv(b.csv, this.viewer(req));
  }
  @Needs('catalog.manage') @Post('imports/products/commit')
  commitImport(@Body(new Zod(importCommitSchema)) b: z.infer<typeof importCommitSchema>, @Req() req: Req) {
    return this.catalog.importCsv(b.csv, this.viewer(req), b.requestId);
  }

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
  @Allow('device') @Needs('sales.bill') @Get('samples/by-code/:code')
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
    runStockReminders(store);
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
        [CatalogService, new CatalogService(store)],
        [SupplierService, new SupplierService(store)],
        [PurchaseService, new PurchaseService(store)],
        [LanServer, lan],
        [DESKTOP_TOKEN, options.desktopToken],
      ]),
      { logger: ['error', 'warn'], abortOnError: false },
    );
    app.useBodyParser('json', { limit: '3mb' }); // room for a CSV import
    app.setGlobalPrefix('api/v1');
    await app.init();
    handler = app.getHttpAdapter().getInstance() as RequestListener;

    const local = http.createServer(handler);
    await new Promise<void>((resolve, reject) => {
      local.once('error', reject);
      local.listen(0, '127.0.0.1', resolve);
    });
    if (store.setting('lan_enabled') === 'true') await lan.enable();
    const reminders=setInterval(()=>{
      try { runStockReminders(store); }
      catch (error) { console.error('Stock reminder check failed',error); }
    },60_000);
    reminders.unref();
    return {
      port: (local.address() as AddressInfo).port,
      store,
      prints,
      lan,
      async close() {
        clearInterval(reminders);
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
