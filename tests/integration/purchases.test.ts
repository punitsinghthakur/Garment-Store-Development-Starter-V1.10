import { runStockReminders, readStockAlerts } from '../../apps/backend/src/stock-alerts';
import { encode } from 'jpeg-js';
import { expect, test } from 'vitest';
import type { ConfirmPurchase, Product, Supplier } from '@garment/contracts';
import { TOKEN, addUser, paired, start, type Backend } from '../server';
import { pinned, tempDir } from '../helpers';
import { owner } from '../fixtures';

const jpeg = (shade:number) => 'data:image/jpeg;base64,' + encode({
  data:Buffer.alloc(16*16*4,shade),width:16,height:16,
}).data.toString('base64');

const profile = { name: 'Trial Dealer', company: '', contactPerson: '', phone: '', whatsapp: '', email: '', address: '', gstRegistered: false, gstin: '', pan: '', paymentTermsDays: 30, creditLimitPaise: null };
async function seed(b: Backend) {
  const supplier = (await b.desktop('POST','/suppliers',{requestId:'dealer-purchase-test',profile})).body as Supplier;
  const product = (await b.desktop('POST','/products',{ requestId:'product-purchase-test',
    product:{name:'Trial Shirt',category:'Shirts',subcategory:'',brand:'',gender:'men',fabric:'Cotton',design:'',season:'',unit:'pcs',hsn:'6205'},
    variants:[{size:'L',color:'Blue',sku:'TRIAL-L',barcode:'',mrpPaise:100000,pricePaise:80000,floorPaise:null},{size:'XL',color:'Black',sku:'TRIAL-XL',barcode:'',mrpPaise:100000,pricePaise:80000,floorPaise:null}]
  })).body as Product;
  const first = product.variants.find(v=>v.sku==='TRIAL-L')!, second = product.variants.find(v=>v.sku==='TRIAL-XL')!;
  const receipt: ConfirmPurchase = { requestId:'purchase-request-001', supplierId:supplier.id, invoiceNumber:'TRIAL-001', invoiceDate:'2025-01-01', lines:[{variantId:first.id,quantity:10,unitCostPaise:50000},{variantId:second.id,quantity:5,unitCostPaise:60000}] };
  return {supplier,first,second,receipt};
}

test('receipt confirms once, stock and payable reconcile, and snapshots survive edits and restart', async () => {
  const dir=tempDir(), b=await start(dir);
  const {receipt,first,second}=await seed(b);
  expect((await b.desktop('GET','/inventory?q=TRIAL-L')).body.items[0]).toMatchObject({available:0,variantId:first.id});
  const responses=await Promise.all([b.desktop('POST','/purchases',receipt),b.desktop('POST','/purchases',receipt)]);
  expect(responses.map(r=>r.status)).toEqual([201,201]);
  const id=responses[0].body.id;
  expect(responses[1].body.id).toBe(id);
  expect(responses[0].body).toMatchObject({quantity:15,totalPaise:800000,supplierName:'Trial Dealer'});
  expect((await b.desktop('GET','/inventory?q=TRIAL-L')).body.items[0].available).toBe(10);
  expect((await b.desktop('GET','/inventory?q=TRIAL-XL')).body.items[0].available).toBe(5);
  expect((await b.desktop('GET','/purchases?q=TRIAL-001')).body.total).toBe(1);
  expect((await b.desktop('POST','/purchases',{...receipt,lines:[{variantId:first.id,quantity:1,unitCostPaise:50000}]})).status).toBe(409);
  expect((await b.desktop('POST','/purchases',{...receipt,requestId:'other-retry-001',invoiceNumber:'trial-001'})).status).toBe(409);
  expect(b.store.db.prepare('SELECT sum(available_quantity) FROM inventory_balances').pluck().get()).toBe(15);
  expect(b.store.db.prepare('SELECT sum(available_quantity) FROM purchase_batches').pluck().get()).toBe(15);
  expect(b.store.db.prepare('SELECT sum(quantity) FROM stock_movements').pluck().get()).toBe(15);
  expect(b.store.db.prepare('SELECT sum(debit_paise) AS debit,sum(credit_paise) AS credit FROM journal_lines').get()).toEqual({debit:800000,credit:800000});
  expect(b.store.db.prepare("SELECT credit_paise FROM journal_lines WHERE account='supplier_payable'").pluck().get()).toBe(800000);
  expect(() => b.store.db.exec('DELETE FROM stock_movements')).toThrow(/append-only/);
  expect(() => b.store.db.exec('UPDATE purchase_items SET quantity=100')).toThrow(/immutable/);
  expect(() => b.store.db.exec('DELETE FROM journal_lines')).toThrow(/append-only/);
  await b.desktop('PUT','/variants/'+second.id,{version:second.version,sku:'RENAMED-XL',active:true});
  expect((await b.desktop('GET','/purchases/'+id)).body.lines.find((l:{variantId:string})=>l.variantId===second.id).sku).toBe('TRIAL-XL');
  await b.close();
  const reopened=await start(dir);
  expect((await reopened.desktop('GET','/inventory?q=TRIAL-L')).body.items[0].available).toBe(10);
  expect((await reopened.desktop('GET','/purchases/'+id)).body.totalPaise).toBe(800000);
});

test('bad second item rolls back receipt, movements, inventory, journal and audit', async () => {
  const b=await start(), {receipt,first}=await seed(b);
  const invalid={...receipt,lines:[receipt.lines[0],{variantId:'not-a-variant',quantity:8,unitCostPaise:40000}]};
  expect((await b.desktop('POST','/purchases',invalid)).status).toBe(400);
  for (const table of ['purchases','purchase_items','purchase_batches','stock_movements','journal_entries','journal_lines','inventory_balances'])
    expect(b.store.db.prepare('SELECT count(*) FROM '+table).pluck().get()).toBe(0);
  expect((await b.desktop('GET','/inventory?q=TRIAL-L')).body.items[0].available).toBe(0);
  expect((await b.desktop('POST','/purchases',{...receipt,lines:[{variantId:first.id,quantity:0,unitCostPaise:100}]})).status).toBe(400);
  expect((await b.desktop('POST','/purchases',{...receipt,lines:[receipt.lines[0],receipt.lines[0]]})).status).toBe(400);
  expect((await b.desktop('POST','/purchases',{...receipt,invoiceDate:'2025-02-30'})).status).toBe(400);
  expect((await b.desktop('POST','/purchases',receipt)).status).toBe(201);
});

test('purchase data stays admin-only; permitted stock reads contain no supplier or cost; simulated LAN refreshes', async () => {
  const b=await start(), {receipt}=await seed(b);
  const made=await b.desktop('POST','/purchases',receipt);
  const {phone}=await paired(b);
  expect((await pinned(phone,'GET','/inventory?q=TRIAL-L')).body.items[0].available).toBe(10);
  expect((await pinned(phone,'GET','/purchases/'+made.body.id)).status).toBe(200);
  const update=await b.desktop('PUT','/inventory/'+receipt.lines[1].variantId+'/rule',{version:0,limits:{minimum:10,critical:3,target:20}});
  expect(update.status).toBe(200);
  expect((await pinned(phone,'GET','/stock-alerts')).body).toMatchObject({active:1,items:[{level:'low',quantity:5}]});
  for(const role of ['cashier','manager','staff'] as const){
    const user=await addUser(b,role);
    const stock=await user.as('GET','/inventory');
    expect(stock.status).toBe(200);
    expect(JSON.stringify(stock.body)).not.toMatch(/supplier|invoice|costPaise|batch|Trial Dealer/i);
    expect((await user.as('GET','/purchase-orders')).status).toBe(403);
    expect((await user.as('POST','/purchase-orders',{...receipt,dueDate:'2027-01-01'})).status).toBe(403);
    expect((await user.as('PUT','/purchase-orders/unknown',{state:'sent'})).status).toBe(403);
    expect((await user.as('GET','/purchases')).status).toBe(403);
    expect((await user.as('GET','/purchases/'+made.body.id)).status).toBe(403);
    expect((await user.as('POST','/purchases',receipt)).status).toBe(403);
  }
  const admin=await addUser(b,'admin');
  expect((await admin.as('GET','/purchases')).status).toBe(200);
  expect((await b.desktop('GET','/inventory',undefined,TOKEN,'')).status).toBe(401);
  expect((await b.desktop('GET','/stock-alerts',undefined,TOKEN,'')).status).toBe(401);
});

test('the product table shows stock and last purchase price; the dealer needs the PIN each time', async () => {
  const b=await start(), {receipt,first,second,supplier}=await seed(b);
  const row=async(as=b.desktop as typeof b.desktop,q='TRIAL-L')=>(await as('GET','/variants?q='+q)).body;
  expect(await row()).toMatchObject({total:1,products:1,items:[{product:'Trial Shirt',size:'L',color:'Blue',stock:0,costPaise:null,gstRate:null,productActive:true}]});
  await b.desktop('POST','/purchases',receipt);
  expect((await row()).items[0]).toMatchObject({stock:10,costPaise:50000,expectedCostPaise:null});
  expect((await b.desktop('GET','/products')).body.items[0].stock).toBe(15);
  expect((await b.desktop('GET',`/variants/${first.id}/movements`)).body).toMatchObject([{kind:'purchase',quantity:10}]);
  const cashier=await addUser(b,'cashier'), manager=await addUser(b,'manager'), admin=await addUser(b,'admin');
  for(const who of [cashier,manager]){
    const seen=await who.as('GET','/variants');
    expect(seen.status).toBe(200);
    expect(JSON.stringify(seen.body)).not.toMatch(/cost|50000|60000|Trial Dealer|supplier/i);
    expect(JSON.stringify((await who.as('GET',`/variants/${first.id}/movements`)).body)).not.toMatch(/cost|Trial Dealer|TRIAL-001/i);
    expect((await who.as('POST',`/variants/${first.id}/dealers`,{pin:owner.pin})).status).toBe(403);
  }
  const ask=(pin:string)=>b.desktop('POST',`/variants/${first.id}/dealers`,{pin});
  const shown=await ask(owner.pin);
  expect(shown.status).toBe(200);
  expect(shown.body).toMatchObject([{name:supplier.name,invoiceNumber:'TRIAL-001',quantity:10}]);
  expect(JSON.stringify(shown.body)).not.toMatch(/cost/i);
  expect((await admin.as('POST',`/variants/${first.id}/dealers`,{pin:owner.pin})).status).toBe(403);
  for(let i=0;i<5;i++) expect((await ask('0000')).status).toBe(403);
  expect((await ask(owner.pin)).status).toBe(429);
  const actions=(await b.desktop('GET','/audit')).body.map((a:{action:string})=>a.action);
  expect(actions).toContain('dealer.reveal');
  expect(actions).toContain('pin.failed');
  await b.desktop('PUT','/variants/'+second.id,{version:second.version,sku:second.sku,active:false});
  expect((await b.desktop('GET','/variants')).body.total).toBe(1);
  expect((await b.desktop('GET','/variants?status=archived')).body.items).toMatchObject([{sku:'TRIAL-XL',active:false,stock:5}]);
});

test('T04 order 100, receive 70 then 30 once, reconcile stock and payable', async () => {
  const b=await start(), {receipt}=await seed(b);
  const path='/purchase-orders';
  const line={...receipt.lines[0],quantity:100};
  const draft={supplierId:receipt.supplierId,requestId:'order-100',dueDate:'2027-01-01',lines:[line]};
  const order=(await b.desktop('POST',path,draft)).body;
  expect(order.state).toBe('draft');
  expect((await b.desktop('POST',path,draft)).body.id).toBe(order.id);
  expect((await b.desktop('POST',path,{...draft,dueDate:'2027-02-02'})).status).toBe(409);
  const action=(state:string)=>b.desktop('PUT',path+'/'+order.id,{state});
  const first={...receipt,orderId:order.id,lines:[{...line,quantity:70,rejection:{quantity:5,reason:'Torn'}}]};
  expect((await b.desktop('POST','/purchases',first)).status).toBe(409);
  expect((await action('confirmed')).status).toBe(409);
  expect((await action('sent')).body.state).toBe('sent');
  expect((await action('sent')).body.state).toBe('sent');
  expect((await action('confirmed')).body.state).toBe('confirmed');
  for(const table of ['stock_movements','inventory_balances','journal_entries'])
    expect(b.store.db.prepare('SELECT count(*) FROM '+table).pluck().get()).toBe(0);
  expect((await b.desktop('POST','/purchases',{...first,supplierId:'other'})).status).toBe(409);
  expect((await b.desktop('POST','/purchases',{...first,lines:[...first.lines,receipt.lines[1]]})).status).toBe(409);
  expect((await b.desktop('POST','/purchases',{...first,lines:[{...line,quantity:70,rejection:{quantity:31,reason:'Torn'}}]})).status).toBe(409);
  const part=await b.desktop('POST','/purchases',first);
  expect(part.body.lines[0].rejection).toEqual({quantity:5,reason:'Torn'});
  expect(part.body.orderNumber).toBe(order.number);
  const read=async()=> (await b.desktop('GET',path+'?q=Trial')).body.items[0];
  expect(await read()).toMatchObject({state:'partial',lines:[{quantity:100,received:70}]});
  expect((await action('cancelled')).status).toBe(409);
  const last={...first,requestId:'order-last',invoiceNumber:'LAST',lines:[{...line,quantity:30}]};
  expect((await b.desktop('POST','/purchases',{...last,lines:[{...line,quantity:31}]})).status).toBe(409);
  const results=await Promise.all([last,{...last,requestId:'other-last',invoiceNumber:'OTHER'}].map(r=>b.desktop('POST','/purchases',r)));
  expect(results.map(r=>r.status).sort()).toEqual([201,409]);
  expect((await b.desktop('POST','/purchases',first)).body.id).toBe(part.body.id);
  expect(await read()).toMatchObject({state:'full',lines:[{received:100}]});
  expect(b.store.db.prepare('SELECT sum(quantity) FROM stock_movements').pluck().get()).toBe(100);
  expect(b.store.db.prepare('SELECT sum(available_quantity) FROM inventory_balances').pluck().get()).toBe(100);
  expect(b.store.db.prepare('SELECT sum(debit_paise),sum(credit_paise) FROM journal_lines').raw().get()).toEqual([5000000,5000000]);
  const other=(await b.desktop('POST',path,{...draft,requestId:'cancel-test'})).body;
  expect((await b.desktop('PUT',path+'/'+other.id,{state:'cancelled'})).body.state).toBe('cancelled');
  expect((await b.desktop('POST','/purchases',{...last,orderId:other.id,requestId:'cancelled',invoiceNumber:'VOID'})).status).toBe(409);
});

test('invoice components, free stock, payment retries and dealer statement reconcile',async()=>{
  const b=await start(),{receipt,first}=await seed(b);
  const line={...receipt.lines[0],quantity:100,unitCostPaise:65000,bonus:5,discount:30000,freight:10000,cgst:10000,sgst:10000};
  const payment={amountPaise:2000000,mode:'upi',reference:'TEST-01'};
  const invoice={...receipt,lines:[line],payment};
  for (const bad of [{igst:1},{discount:6500001},{bonus:-1},{freight:0.5}])
    expect((await b.desktop('POST','/purchases',{...invoice,lines:[{...line,...bad}]})).status).toBe(400);
  expect((await b.desktop('POST','/purchases',{...invoice,payment:{...payment,amountPaise:6500001}})).status).toBe(400);
  const saved=(await b.desktop('POST','/purchases',invoice)).body;
  expect(saved).toMatchObject({quantity:105,totalPaise:6500000,paidPaise:2000000,lines:[{...line,hsn:'6205',totalPaise:6500000}]});
  expect((await b.desktop('POST','/purchases',invoice)).body.id).toBe(saved.id);
  expect(b.store.db.prepare('SELECT available_quantity FROM inventory_balances WHERE variant_id=?').pluck().get(first.id)).toBe(105);
  expect(b.store.db.prepare('SELECT sum(quantity) FROM stock_movements').pluck().get()).toBe(105);
  const ledger='/suppliers/'+receipt.supplierId+'/ledger';
  expect((await b.desktop('GET',ledger)).body).toMatchObject({total:2,balancePaise:4500000,items:[
    {balance:4500000,debit:2000000,mode:'upi',reference:'TEST-01'},{balance:6500000,credit:6500000}]});
  const path='/purchases/'+saved.id+'/payments';
  const final={requestId:'balance-final',payment:{amountPaise:4500000,mode:'cash',reference:''}};
  const cashier=await addUser(b,'cashier');
  expect((await cashier.as('GET',ledger)).status).toBe(403);
  expect((await cashier.as('POST',path,final)).status).toBe(403);
  expect((await b.desktop('POST',path,{...final,payment:{...final.payment,mode:'bank'}})).status).toBe(400);
  expect((await b.desktop('POST',path,final)).body.paidPaise).toBe(6500000);
  expect((await b.desktop('POST',path,final)).body.paidPaise).toBe(6500000);
  expect((await b.desktop('POST',path,{...final,payment})).status).toBe(409);
  expect((await b.desktop('POST',path,{...final,requestId:'extra-pay'})).status).toBe(409);
  expect((await b.desktop('GET',ledger)).body).toMatchObject({total:3,balancePaise:0});
  expect(b.store.db.prepare('SELECT entry_id FROM journal_lines GROUP BY entry_id HAVING sum(debit_paise)!=sum(credit_paise)').all()).toEqual([]);
  expect(()=>b.store.db.exec('DELETE FROM supplier_payments')).toThrow(/immutable/);
});

test('payment failure reverses the entire receipt transaction',async()=>{
  const b=await start(),{receipt}=await seed(b);
  b.store.db.exec("CREATE TRIGGER reject_payment BEFORE INSERT ON supplier_payments BEGIN SELECT RAISE(ABORT,'test rollback'); END");
  const result=await b.desktop('POST','/purchases',{...receipt,invoicePhoto:jpeg(100),lines:[{...receipt.lines[0],rejection:{quantity:1,reason:'Torn'}}],payment:{amountPaise:50,mode:'cash',reference:''}});
  expect(result.status).toBeGreaterThanOrEqual(400);
  for(const table of ['purchases','purchase_photos','purchase_rejections','inventory_balances','purchase_batches','stock_movements','journal_entries','journal_lines'])
    expect(b.store.db.prepare('SELECT count(*) FROM '+table).pluck().get()).toBe(0);
});

test('invoice photo is verified, immutable, private, deduplicated and restored with the receipt',async()=>{
  const dir=tempDir(),b=await start(dir),{receipt}=await seed(b);
  const input={...receipt,invoicePhoto:jpeg(40)};
  for (const invoicePhoto of ['data:image/png;base64,ZmFrZQ==','data:image/jpeg;base64,/9j/2Q==',jpeg(30).slice(0,-5),'a'.repeat(1500001)])
    expect((await b.desktop('POST','/purchases',{...receipt,invoicePhoto})).status).toBe(400);
  expect((await b.desktop('POST','/purchases',{...input,lines:[{...receipt.lines[0],rejection:{quantity:1,reason:'  '}}]})).status).toBe(400);
  expect((await b.desktop('GET','/purchases')).body.total).toBe(0);
  const saved=(await b.desktop('POST','/purchases',input)).body;
  expect(saved.hasInvoicePhoto).toBe(true);
  expect(JSON.stringify(saved)).not.toContain('base64');
  expect((await b.desktop('POST','/purchases',input)).body.id).toBe(saved.id);
  expect((await b.desktop('POST','/purchases',{...input,invoicePhoto:jpeg(220)})).status).toBe(409);
  expect(b.store.db.prepare('SELECT count(*) FROM purchase_photos').pluck().get()).toBe(1);
  expect(()=>b.store.db.exec('DELETE FROM purchase_photos')).toThrow(/immutable/);
  const path='/purchases/'+saved.id+'/photo';
  const cashier=await addUser(b,'cashier');
  expect((await cashier.as('GET',path)).status).toBe(403);
  expect((await b.desktop('GET','/purchases/missing/photo')).status).toBe(404);
  expect((await b.desktop('GET',path)).body.photo).toBe(input.invoicePhoto);
  expect(JSON.stringify((await b.desktop('GET','/purchases')).body)).not.toContain('base64');
  const backup=await b.store.backup('manual');
  await b.store.restore(backup.name);
  await b.close();
  const reopened=await start(dir);
  expect((await reopened.desktop('GET',path)).body.photo).toBe(input.invoicePhoto);
});

test('refused deliveries remain searchable and auditable without invoicing, stock, fulfilment or payment',async()=>{
  const b=await start(),{receipt}=await seed(b);
  const order=(await b.desktop('POST','/purchase-orders',{...receipt,dueDate:'2027-01-01'})).body;
  for(const state of ['sent','confirmed'])
    expect((await b.desktop('PUT','/purchase-orders/'+order.id,{state})).status).toBe(200);
  const refused=receipt.lines.map(l=>({variantId:l.variantId,quantity:0,unitCostPaise:0,rejection:{quantity:l.quantity,reason:'Wrong size'}}));
  const delivery={...receipt,orderId:order.id,lines:refused,invoicePhoto:jpeg(60)};
  const post=(data:unknown)=>b.desktop('POST','/purchases',data);
  for(const extra of [{bonus:1},{unitCostPaise:10},{freight:10},{discount:1},{cgst:5},{rejection:undefined}])
    expect((await post({...delivery,lines:[{...refused[0],...extra}]})).status).toBe(400);
  const payment={amountPaise:1,mode:'cash',reference:''};
  expect((await post({...delivery,payment})).status).toBe(400);
  expect((await post({...delivery,lines:[{...refused[0],rejection:{quantity:11,reason:'Wrong size'}}]})).status).toBe(409);
  const saved=(await post(delivery)).body;
  expect(saved).toMatchObject({quantity:0,rejectedQuantity:15,totalPaise:0,paidPaise:0,hasInvoicePhoto:true,orderNumber:order.number});
  expect(saved.lines[0]).toMatchObject({...refused[0],batchId:null});
  expect((await post(delivery)).body.id).toBe(saved.id);
  expect((await post(receipt)).status).toBe(409);
  expect((await post({...receipt,requestId:'other-request'})).status).toBe(409);
  const path='/purchases/'+saved.id;
  expect((await b.desktop('GET',path+'/photo')).body.photo).toBe(delivery.invoicePhoto);
  expect((await b.desktop('GET','/purchases?q=TRIAL-001')).body).toMatchObject({total:1,items:[{id:saved.id,rejectedQuantity:15}]});
  expect((await b.desktop('POST',path+'/payments',{requestId:'bad-payment',payment})).status).toBe(409);
  expect((await b.desktop('GET','/purchase-orders')).body.items[0].state).toBe('confirmed');
  for(const table of ['purchases','purchase_items','purchase_batches','stock_movements','inventory_balances','journal_entries','supplier_payments'])
    expect(b.store.db.prepare('SELECT count(*) FROM '+table).pluck().get()).toBe(0);
  expect(()=>b.store.db.exec('DELETE FROM rejected_variants')).toThrow(/immutable/);
  expect(()=>b.store.db.exec('DELETE FROM rejected_deliveries')).toThrow(/immutable/);
  const mixed={...delivery,requestId:'mixed-request',invoiceNumber:'MIXED-1',lines:[receipt.lines[0],refused[1]]};
  expect((await post(mixed)).body).toMatchObject({quantity:10,rejectedQuantity:5,totalPaise:500000,lines:[{quantity:10},{quantity:0,batchId:null}]});
  expect((await b.desktop('GET','/purchase-orders')).body.items[0]).toMatchObject({state:'partial',lines:[{received:10},{received:0}]});
  expect((await post({...mixed,requestId:'replacement',invoiceNumber:'REPLACEMENT-1',lines:[receipt.lines[1]]})).status).toBe(201);
  expect((await b.desktop('GET','/purchase-orders')).body.items[0].state).toBe('full');
  expect(b.store.db.prepare('SELECT sum(quantity) FROM stock_movements').pluck().get()).toBe(15);
});

test('receipt before invoice posts stock once, clears estimate, and records actual payable once',async()=>{
  const dir=tempDir(),b=await start(dir),{receipt}=await seed(b);
  const pending={...receipt,invoiceLater:true,invoiceNumber:'GRN-15'};
  const payment={mode:'cash',amountPaise:200000,reference:''};
  const post=(body:unknown)=>b.desktop('POST','/purchases',body);
  expect((await post({...pending,payment})).status).toBe(400);
  const r=(await post(pending)).body;
  expect(r).toMatchObject({awaitingInvoice:1,deliveryRef:'GRN-15',estimatePaise:800000,quantity:15});
  expect((await post(pending)).body.id).toBe(r.id);
  const balance=(account:string)=>b.store.db.prepare('SELECT coalesce(sum(debit_paise-credit_paise),0) FROM journal_lines WHERE account=?').pluck().get(account);
  expect(balance('inventory')).toBe(800000);
  expect(balance('goods_received_not_invoiced')).toBe(-800000);
  expect(balance('supplier_payable')).toBe(0);
  const path='/purchases/'+r.id;
  expect((await b.desktop('POST',path+'/payments',{requestId:'early-pay',payment})).status).toBe(409);
  const bill={...receipt,requestId:'invoice-final-15',invoiceNumber:'INV-REAL',payment,invoicePhoto:jpeg(130),
    lines:[{...receipt.lines[0],unitCostPaise:45000,freight:500},receipt.lines[1]]};
  const link=(body:unknown)=>b.desktop('POST',path+'/invoice',body);
  const cashier=await addUser(b,'cashier');
  expect((await cashier.as('POST',path+'/invoice',bill)).status).toBe(403);
  for(const change of [{supplierId:'other'},{lines:bill.lines.slice(1)},{lines:[{...bill.lines[0],bonus:1},bill.lines[1]]}])
    expect((await link({...bill,...change})).status).toBe(409);
  expect((await link({...bill,invoicePhoto:'data:image/jpeg;base64,/9j/2Q=='})).status).toBe(400);
  expect(b.store.db.prepare('SELECT count(*) FROM linked_invoices').pluck().get()).toBe(0);
  const results=await Promise.all([link(bill),link(bill)]);
  for(const response of results) expect(response.body).toMatchObject({awaitingInvoice:0,invoiceNumber:'INV-REAL',
    deliveryRef:'GRN-15',estimatePaise:800000,totalPaise:750500,paidPaise:200000,hasInvoicePhoto:true});
  expect((await link({...bill,requestId:'invoice-second'})).status).toBe(409);
  expect((await link({...bill,invoiceNumber:'changed'})).status).toBe(409);
  expect((await post({...receipt,invoiceNumber:' inv-real ',requestId:'duplicate-bill'})).status).toBe(409);
  expect(balance('inventory')).toBe(750500);
  expect(balance('goods_received_not_invoiced')).toBe(0);
  expect(balance('supplier_payable')).toBe(-550500);
  expect(b.store.db.prepare('SELECT sum(quantity) FROM stock_movements').pluck().get()).toBe(15);
  expect(b.store.db.prepare('SELECT count(*) FROM purchase_batches').pluck().get()).toBe(2);
  expect(b.store.db.prepare('SELECT entry_id FROM journal_lines GROUP BY entry_id HAVING sum(debit_paise)!=sum(credit_paise)').all()).toEqual([]);
  expect(()=>b.store.db.exec('DELETE FROM linked_invoices')).toThrow(/immutable/);
  const ledger=(await b.desktop('GET','/suppliers/'+receipt.supplierId+'/ledger')).body;
  expect(ledger).toMatchObject({balancePaise:550500,items:[{invoiceNumber:'INV-REAL'},{invoiceNumber:'INV-REAL'}]});
  await b.close();
  const reopened=await start(dir);
  for(const q of ['GRN-15','INV-REAL']) expect((await reopened.desktop('GET','/purchases?q='+q)).body.total).toBe(1);
  expect((await reopened.desktop('GET',path)).body.lines[0]).toMatchObject({unitCostPaise:45000,totalPaise:450500});
});

test('invoicing a partial order at a higher rate leaves its outstanding quantity unchanged',async()=>{
  const b=await start(),{receipt}=await seed(b);
  const order=(await b.desktop('POST','/purchase-orders',{...receipt,dueDate:'2027-01-01'})).body;
  const line={...receipt.lines[0],quantity:4};
  const pending={...receipt,orderId:order.id,invoiceLater:true,invoiceNumber:'ORDER-GRN',lines:[line]};
  expect((await b.desktop('POST','/purchases',pending)).status).toBe(409);
  for(const state of ['sent','confirmed'])
    expect((await b.desktop('PUT','/purchase-orders/'+order.id,{state})).status).toBe(200);
  const r=(await b.desktop('POST','/purchases',pending)).body;
  expect(r).toMatchObject({awaitingInvoice:1,orderNumber:order.number,totalPaise:200000});
  const current=async()=>(await b.desktop('GET','/purchase-orders')).body.items[0];
  const partial=await current();
  expect(partial).toMatchObject({state:'partial',lines:[{received:4},{received:0}]});
  const bill={...receipt,requestId:'order-bill',lines:[{...line,unitCostPaise:55000}]};
  const link=(body:unknown)=>b.desktop('POST','/purchases/'+r.id+'/invoice',body);
  expect((await link({...bill,lines:[{...line,quantity:5}]})).status).toBe(409);
  expect((await link(bill)).body).toMatchObject({awaitingInvoice:0,orderNumber:order.number,totalPaise:220000});
  expect(await current()).toEqual(partial);
  expect(b.store.db.prepare("SELECT sum(debit_paise-credit_paise) FROM journal_lines WHERE account='inventory'").pluck().get()).toBe(220000);
  expect(b.store.db.prepare('SELECT sum(quantity) FROM stock_movements').pluck().get()).toBe(4);
});

test('T07 variant thresholds follow receipts and survive restart, reset and stale writes',async()=>{
  const dir=tempDir(),b=await start(dir),{first,receipt}=await seed(b);
  const path='/inventory/'+first.id+'/rule';
  const limits={minimum:10,critical:3,target:20};
  const rule={version:0,limits};
  const cashier=await addUser(b,'cashier');
  expect((await cashier.as('PUT',path,rule)).status).toBe(403);
  for(const change of [{critical:10},{critical:-1},{minimum:0},{target:9},{minimum:5.5}])
    expect((await b.desktop('PUT',path,{...rule,limits:{...limits,...change}})).status).toBe(400);
  const revision=b.store.revision;
  for(let i=0;i<2;i++) expect((await b.desktop('PUT',path,rule)).body).toEqual({version:1});
  expect(b.store.revision).toBe(revision+1);
  expect(b.store.db.prepare('SELECT count(*) FROM stock_rules').pluck().get()).toBe(1);
  expect((await b.desktop('PUT',path,{version:0,limits:null})).status).toBe(409);
  const search='/inventory?q=TRIAL-L';
  for(const [quantity,available,level] of [[0,0,'out'],[3,3,'critical'],[4,7,'low'],[3,10,'normal']] as const){
    if(quantity) expect((await b.desktop('POST','/purchases',{...receipt,requestId:'replenish-'+available,
      invoiceNumber:'RESTOCK-'+available,lines:[{...receipt.lines[0],quantity}]})).status).toBe(201);
    expect((await b.desktop('GET',search)).body.items[0]).toMatchObject({...limits,level,available,ruleVersion:1});
    expect((await b.desktop('GET',search+'&attention=1')).body.total).toBe(available<10?1:0);
  }
  await b.close();
  const reopened=await start(dir);
  expect((await reopened.desktop('GET',search)).body.items[0]).toMatchObject({...limits,level:'normal'});
  reopened.store.db.prepare('UPDATE products SET low_stock=12').run();
  expect((await reopened.desktop('GET',search)).body.items[0].level).toBe('normal');
  expect((await reopened.desktop('PUT',path,{version:1,limits:null})).body).toEqual({version:2});
  expect((await reopened.desktop('GET',search)).body.items[0]).toMatchObject({minimum:12,critical:null,target:null,level:'low'});
  expect(()=>reopened.store.db.exec('DELETE FROM stock_rules')).toThrow(/immutable/);
});

test('T07 one active shortage through low and critical, daily deduplication, closure and recurrence',async()=>{
  const b=await start(),{first,receipt}=await seed(b);
  const db=b.store.db;
  const user=db.prepare('SELECT id FROM users LIMIT 1').pluck().get() as string;
  const alerts=async()=>(await b.desktop('GET','/stock-alerts')).body;
  const cashier=await addUser(b,'cashier');
  await b.desktop('PUT','/roles/cashier',{permissions:['audit.view']});
  expect((await cashier.as('GET','/stock-alerts')).status).toBe(403);
  expect((await alerts()).active).toBe(0);
  const path='/inventory/'+first.id+'/rule';
  const limits={minimum:10,critical:3,target:20};
  expect((await b.desktop('PUT',path,{version:0,limits})).status).toBe(200);
  const opened=await alerts();
  expect(opened).toMatchObject({active:1,items:[{sku:'TRIAL-L',quantity:0,level:'out'}]});
  const id=opened.items[0].id;
  const receive=(quantity:number)=>b.desktop('POST','/purchases',{...receipt,requestId:'alert-receive-'+quantity,
    invoiceNumber:'INV-'+quantity,lines:[{...receipt.lines[0],quantity}]});
  expect((await receive(3)).status).toBe(201);
  expect((await alerts()).items[0]).toMatchObject({id,quantity:3,level:'critical'});
  expect((await receive(4)).status).toBe(201);
  expect((await alerts()).items[0]).toMatchObject({id,quantity:7,level:'low'});
  const tick=(iso:string)=>{
    const now=new Date(iso);
    runStockReminders(b.store,now);
    return readStockAlerts(b.store,user,0,false,now);
  };
  db.prepare('UPDATE stock_alerts SET opened_at=?').run('2031-04-02T02:00:00.000Z');
  expect(tick('2031-04-02T03:29:59Z').reminders).toBe(0);
  expect(tick('2031-04-02T03:30:00Z')).toMatchObject({day:'2031-04-02',reminders:1});
  expect(tick('2031-04-02T06:00:00Z').reminders).toBe(1);
  expect(tick('2031-04-03T03:30:00Z').reminders).toBe(1);
  expect(db.prepare('SELECT count(*) FROM stock_daily').pluck().get()).toBe(2);
  expect((await receive(5)).status).toBe(201);
  expect(tick('2031-04-04T03:30:00Z')).toMatchObject({active:0,closed:1,reminders:0});
  expect(db.prepare('SELECT count(*) FROM stock_daily').pluck().get()).toBe(2);
  expect((await b.desktop('GET','/stock-alerts?closed=1')).body.items[0]).toMatchObject({id,level:'closed',quantity:0,minimum:10});
  expect((await b.desktop('PUT',path,{version:1,limits:{...limits,minimum:13}})).status).toBe(200);
  expect((await alerts()).items[0].id).not.toBe(id);
  expect((await b.desktop('PUT',path,{version:2,limits:null})).status).toBe(200);
  expect(await alerts()).toMatchObject({active:0,closed:2});
});

test('T07 startup catches up only the latest daily list and respects product archive and rollback',async()=>{
  const dir=tempDir(),b=await start(dir);
  await seed(b);
  const db=b.store.db;
  db.exec('UPDATE products SET low_stock=10');
  db.prepare('UPDATE stock_alerts SET opened_at=?').run('2020-01-01T00:00:00.000Z');
  await b.close();
  const next=await start(dir);
  const alerts=async()=>(await next.desktop('GET','/stock-alerts')).body;
  expect(await alerts()).toMatchObject({active:2,reminders:2});
  runStockReminders(next.store);
  expect(next.store.db.prepare('SELECT count(*) FROM stock_daily').pluck().get()).toBe(1);
  expect(JSON.stringify(await alerts())).not.toMatch(/cost|supplier|dealer|price/i);
  next.store.db.exec('BEGIN; UPDATE products SET active=0; ROLLBACK');
  expect((await alerts()).active).toBe(2);
  next.store.db.exec('UPDATE products SET active=0');
  expect(await alerts()).toMatchObject({active:0,reminders:0,closed:2});
  next.store.db.exec('UPDATE products SET active=1');
  expect(await alerts()).toMatchObject({active:2,reminders:0,closed:2});
});

test('custom shop reminder time, 24-hour snooze, early resume and permissions',async()=>{
  const b=await start(),{first}=await seed(b);
  const db=b.store.db;
  const user=db.prepare('SELECT id FROM users LIMIT 1').pluck().get() as string;
  const read=(now=new Date())=>readStockAlerts(b.store,user,0,false,now);
  const cashier=await addUser(b,'cashier');
  const path='/stock-alerts/time', schedule={time:'11:45',version:0};
  expect((await cashier.as('PUT',path,schedule)).status).toBe(403);
  expect((await b.desktop('PUT',path,{...schedule,time:'24:00'})).status).toBe(400);
  for(let i=0;i<2;i++) expect((await b.desktop('PUT',path,schedule)).body).toEqual({version:1});
  expect((await b.desktop('PUT',path,{...schedule,time:'12:30'})).status).toBe(409);
  expect(read()).toMatchObject({time:'11:45',scheduleVersion:1});
  await b.desktop('PUT','/inventory/'+first.id+'/rule',{version:0,limits:{minimum:5,critical:1,target:12}});
  const id=read().items[0].id, snooze='/stock-alerts/'+id+'/snooze';
  const pause={paused:true,version:0};
  expect((await cashier.as('PUT',snooze,pause)).status).toBe(403);
  await b.desktop('PUT',snooze,pause);
  const until=read().items[0].snoozeUntil!;
  expect(Date.parse(until)-Date.now()).toBeGreaterThan(86_300_000);
  await b.desktop('PUT',snooze,pause);
  expect(read().items[0]).toMatchObject({snoozeUntil:until,snoozeVersion:1});
  expect(read(new Date(until)).items[0].snoozeUntil).toBeNull();
  runStockReminders(b.store);
  expect(read()).toMatchObject({active:1,reminders:0});
  expect((await b.desktop('PUT',snooze,{paused:false,version:0})).status).toBe(409);
  expect((await b.desktop('PUT',snooze,{paused:false,version:1})).status).toBe(200);
  expect(read().items[0].snoozeUntil).toBeNull();
  db.prepare('UPDATE stock_alerts SET opened_at=?').run('2031-05-01T02:00:00.000Z');
  for(const [time,count] of [['06:14:59',0],['06:15:00',1]] as const) {
    const now=new Date('2031-05-01T'+time+'Z');
    runStockReminders(b.store,now);
    expect(read(now).reminders).toBe(count);
  }
  await b.desktop('PUT','/inventory/'+first.id+'/rule',{version:1,limits:null});
  expect((await b.desktop('PUT',snooze,{paused:true,version:2})).status).toBe(409);
});

test('bulk limits reject duplicate variants, rollback as a unit and replay safely',async()=>{
  const b=await start(),{first,second}=await seed(b);
  const path='/inventory/rules', limits={minimum:10,critical:3,target:20};
  const variants=[first,second].map(v=>({id:v.id,version:0}));
  const save=(rows:typeof variants)=>b.desktop('PUT',path,{limits,variants:rows});
  const cashier=await addUser(b,'cashier');
  expect((await cashier.as('PUT',path,{limits,variants})).status).toBe(403);
  expect((await save([variants[0],variants[0]])).status).toBe(400);
  expect((await save([variants[0],{...variants[1],version:1}])).status).toBe(409);
  expect((await b.desktop('GET','/stock-alerts')).body.active).toBe(0);
  for(let i=0;i<2;i++) expect((await save(variants)).body).toEqual({count:2});
  expect(b.store.db.prepare('SELECT count(*) FROM stock_rules').pluck().get()).toBe(2);
  expect((await b.desktop('GET','/stock-alerts')).body.active).toBe(2);
});

test('reorder deducts outstanding sent and confirmed pieces once and excludes drafts and cancellations',async()=>{
  const b=await start(),{receipt,first}=await seed(b);
  const path='/inventory/'+first.id+'/reorder';
  const get=async()=>(await b.desktop('GET',path)).body;
  expect((await b.desktop('GET',path)).status).toBe(409);
  await b.desktop('PUT','/inventory/'+first.id+'/rule',{version:0,limits:{minimum:10,critical:3,target:20}});
  const manager=await addUser(b,'manager');
  expect((await manager.as('GET',path)).status).toBe(403);
  const create=async(requestId:string)=>(await b.desktop('POST','/purchase-orders',{...receipt,requestId,dueDate:'2031-05-01',lines:[receipt.lines[0]]})).body.id;
  const id=await create('reorder-first');
  const update=(key:string,state:string)=>b.desktop('PUT','/purchase-orders/'+key,{state});
  expect(await get()).toEqual({target:20,available:0,incoming:0,suggested:20});
  await update(id,'sent');
  expect((await get()).suggested).toBe(10);
  await update(id,'confirmed');
  await b.desktop('POST','/purchases',{...receipt,orderId:id,lines:[{...receipt.lines[0],quantity:4}]});
  expect(await get()).toEqual({target:20,available:4,incoming:6,suggested:10});
  const other=await create('reorder-second');
  await update(other,'sent');
  expect((await get()).suggested).toBe(0);
  await update(other,'cancelled');
  expect((await get()).suggested).toBe(10);
});

test('category limits feed reorder and alerts while product and variant overrides win',async()=>{
  const b=await start(),{first,receipt}=await seed(b);
  await b.desktop('POST','/purchases',receipt);
  const items=async()=>(await b.desktop('GET','/inventory')).body.items;
  const path='/inventory/category/'+(await items())[0].categoryId;
  const limits={minimum:12,critical:6,target:20};
  const cashier=await addUser(b,'cashier');
  expect((await cashier.as('PUT',path,{version:0,limits})).status).toBe(403);
  expect((await b.desktop('PUT',path,{version:0,limits})).status).toBe(200);
  expect((await b.desktop('GET','/stock-alerts')).body.active).toBe(2);
  expect((await b.desktop('GET','/inventory/'+first.id+'/reorder')).body.suggested).toBe(10);
  expect((await b.desktop('PUT',path,{version:0,limits:null})).status).toBe(409);
  await b.desktop('PUT','/inventory/'+first.id+'/rule',{version:0,limits:{...limits,minimum:8}});
  expect((await b.desktop('GET','/inventory?attention=1')).body.items).toMatchObject([{level:'critical',ruleSource:'category'}]);
  b.store.db.exec('UPDATE products SET low_stock=4');
  expect((await b.desktop('GET','/stock-alerts')).body.active).toBe(0);
  expect(await items()).toEqual(expect.arrayContaining([expect.objectContaining({ruleSource:'product',target:null}),expect.objectContaining({ruleSource:'variant',minimum:8})]));
  b.store.db.exec('UPDATE products SET low_stock=NULL');
  expect((await b.desktop('GET','/stock-alerts')).body.active).toBe(1);
  await b.desktop('PUT',path,{version:1,limits:null});
  expect((await b.desktop('GET','/stock-alerts')).body.active).toBe(0);
});

test('counts reconcile FIFO batches and weighted value, detect stale revisions and reject duplicate changes',async()=>{
  const dir=tempDir(),b=await start(dir),{first,receipt}=await seed(b);
  const path='/inventory/'+first.id+'/count',db=b.store.db;
  const read=async()=>(await b.desktop('GET',path)).body;
  const post=(body:unknown)=>b.desktop('POST',path,body);
  const draft=async(counted:number)=>{
    const {available:expected,revision}=await read();
    return {counted,expected,revision,reason:'Shelf count',requestId:crypto.randomUUID()};
  };
  const stale=await draft(4);
  await b.desktop('POST','/purchases',{...receipt,lines:[receipt.lines[0]]});
  expect((await post(stale)).status).toBe(409);
  await b.desktop('POST','/purchases',{...receipt,requestId:'count-more',invoiceNumber:'B2',
    lines:[{...receipt.lines[0],unitCostPaise:70000}]});
  expect(await read()).toMatchObject({available:20,movements:20,batches:20});
  const input=await draft(8);
  expect((await post({...input,reason:''})).status).toBe(400);
  expect((await post({...input,counted:-1})).status).toBe(400);
  const results=await Promise.all([post(input),post(input)]);
  expect(results[0].status).toBe(201);
  expect(results[0].body.id).toBe(results[1].body.id);
  expect((await post({...input,counted:7})).status).toBe(409);
  expect(await read()).toMatchObject({available:8,movements:8,batches:8});
  expect(db.prepare('SELECT available_quantity FROM purchase_batches ORDER BY rowid').pluck().all()).toEqual([0,8]);
  expect(db.prepare('SELECT value_delta FROM physical_counts').pluck().get()).toBe(-720000);
  expect((await post(await draft(11))).status).toBe(201);
  expect((await post(await draft(11))).status).toBe(201);
  expect((await post(await draft(0))).status).toBe(201);
  expect(await read()).toMatchObject({available:0,movements:0,batches:0});
  expect(db.prepare("SELECT sum(debit_paise-credit_paise) FROM journal_lines WHERE account='inventory'").pluck().get()).toBe(0);
  expect(db.prepare('SELECT entry_id FROM journal_lines GROUP BY entry_id HAVING sum(debit_paise)!=sum(credit_paise)').all()).toEqual([]);
  expect(()=>db.exec('DELETE FROM physical_counts')).toThrow(/immutable/);
  await b.close();
  const next=await start(dir);
  expect((await next.desktop('GET',path)).body.history).toHaveLength(4);
});

test('count adjustment protects costs, rejects unreconciled records and rolls back failed posting',async()=>{
  const b=await start(),{first,receipt}=await seed(b),db=b.store.db;
  const path='/inventory/'+first.id+'/count';
  const read=async()=>(await b.desktop('GET',path)).body;
  const post=(body:unknown)=>b.desktop('POST',path,body);
  const body={requestId:crypto.randomUUID(),revision:(await read()).revision,expected:0,counted:5,unitCostPaise:45000,reason:'Opening count'};
  const cashier=await addUser(b,'cashier'),manager=await addUser(b,'manager');
  expect((await cashier.as('GET',path)).status).toBe(403);
  expect((await cashier.as('POST',path,body)).status).toBe(403);
  expect((await manager.as('POST',path,body)).status).toBe(403);
  db.exec("CREATE TRIGGER count_failure BEFORE INSERT ON journal_lines BEGIN SELECT RAISE(ABORT,'test rollback'); END");
  expect((await post(body)).status).toBe(500);
  expect(await read()).toMatchObject({available:0,movements:0,batches:0,history:[]});
  db.exec('DROP TRIGGER count_failure');
  expect((await post(body)).status).toBe(201);
  expect(JSON.stringify((await manager.as('GET',path)).body)).not.toMatch(/45000|cost|dealer|value_delta/i);
  const change={...body,unitCostPaise:undefined,expected:5,counted:4,requestId:crypto.randomUUID(),revision:(await read()).revision};
  db.exec('UPDATE inventory_balances SET available_quantity=6');
  expect((await post({...change,expected:6})).status).toBe(409);
  db.exec('UPDATE inventory_balances SET available_quantity=5');
  await b.desktop('POST','/purchases',{...receipt,invoiceLater:true});
  expect((await read()).pending).toBe(true);
  expect((await post({...change,expected:15,revision:(await read()).revision})).status).toBe(409);
});

test('onsite transfers conserve quantity, reconcile counts, enforce inspection and preserve batch allocations',async()=>{
  const b=await start(),{first,receipt}=await seed(b);
  const db=b.store.db;
  await b.desktop('POST','/purchases',receipt);
  const path='/inventory/'+first.id;
  const current=async()=>(await b.desktop('GET','/inventory?q=TRIAL-L')).body.items[0];
  const snapshot=async()=>(await b.desktop('GET',path+'/count')).body;
  const draft=async(from:string,to:string,quantity:number)=>({requestId:crypto.randomUUID(),from,to,quantity,
    reason:'Shelf inspection',revision:(await current()).movementRevision});
  const move=(body:unknown)=>b.desktop('POST',path+'/transfer',body);
  const reserve=await draft('available','reserved',4);
  const cashier=await addUser(b,'cashier');
  expect((await cashier.as('POST',path+'/transfer',reserve)).status).toBe(403);
  expect((await move({...reserve,reason:' '})).status).toBe(400);
  expect((await move({...reserve,quantity:11})).status).toBe(409);
  const stale=await draft('available','damaged',1);
  const saved=await move(reserve);
  expect(saved.status).toBe(201);
  expect((await move(reserve)).body).toEqual(saved.body);
  expect((await move({...reserve,quantity:3})).status).toBe(409);
  expect((await move(stale)).status).toBe(409);
  expect(await current()).toMatchObject({available:6,reserved:4,onsite:10});
  expect((await move(await draft('reserved','quarantine',3))).status).toBe(201);
  expect((await move(await draft('quarantine','damaged',2))).status).toBe(201);
  expect(await current()).toMatchObject({available:6,reserved:1,quarantine:1,damaged:2,onsite:10});
  const release=await draft('damaged','available',2);
  expect((await move(release)).status).toBe(400);
  expect((await move({...release,to:'reserved'})).status).toBe(400);
  expect((await move({...release,inspected:true})).status).toBe(201);
  expect(await snapshot()).toMatchObject({available:8,batches:8,movements:8,onsite:10});
  expect((await b.desktop('POST',path+'/count',{requestId:crypto.randomUUID(),expected:8,counted:6,
    revision:(await snapshot()).revision,reason:'Two missing'})).status).toBe(201);
  expect(db.prepare('SELECT value_delta FROM physical_counts').pluck().get()).toBe(-100000);
  expect(await current()).toMatchObject({available:6,onsite:8});
  expect(db.prepare("SELECT sum(quantity) FROM stock_movements WHERE source_type='transfer'").pluck().get()).toBe(0);
  expect(()=>db.exec('DELETE FROM stock_transfers')).toThrow(/immutable/);
});

test('new count lots, all pieces held, rollback, restart and movement age filter',async()=>{
  const dir=tempDir(),b=await start(dir),{first}=await seed(b);
  const path='/inventory/'+first.id;
  const db=b.store.db;
  const count=async(expected:number,counted:number)=>b.desktop('POST',path+'/count',{requestId:crypto.randomUUID(),
    revision:(await b.desktop('GET',path+'/count')).body.revision,expected,counted,reason:'Shelf check',
    unitCostPaise:counted===5?10000:undefined});
  expect((await count(0,5)).status).toBe(201);
  const transfer={requestId:crypto.randomUUID(),from:'available',to:'reserved',quantity:5,revision:1,reason:'Customer hold'};
  db.exec("CREATE TRIGGER reject_leg BEFORE INSERT ON stock_movements WHEN NEW.bucket='reserved' BEGIN SELECT RAISE(ABORT,'test rollback'); END");
  expect((await b.desktop('POST',path+'/transfer',transfer)).status).toBe(500);
  db.exec('DROP TRIGGER reject_leg');
  expect(db.prepare('SELECT available FROM count_lots').pluck().get()).toBe(5);
  expect((await b.desktop('POST',path+'/transfer',transfer)).status).toBe(201);
  expect((await count(0,2)).status).toBe(201);
  expect(db.prepare('SELECT sum(value_delta) FROM physical_counts').pluck().get()).toBe(70000);
  await b.close();
  const next=await start(dir);
  expect((await next.desktop('GET','/inventory?q=TRIAL-L')).body.items[0]).toMatchObject({available:2,onsite:7,reserved:5});
  expect((await next.desktop('GET','/inventory?idleDays=90')).body.total).toBe(0);
  expect((await next.desktop('GET','/inventory?idleDays=0')).status).toBe(400);
  const future=Date.now()+91*86400000;
  const {vi}=await import('vitest');
  const {PurchaseService}=await import('../../apps/backend/src/purchases');
  const user=next.store.db.prepare('SELECT id FROM users LIMIT 1').pluck().get() as string;
  const clock=vi.spyOn(Date,'now').mockReturnValue(future);
  try { expect(new PurchaseService(next.store).stock({q:'',page:0,idleDays:90},user).total).toBe(1); }
  finally {clock.mockRestore();}
});
