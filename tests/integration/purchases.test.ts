import { expect, test } from 'vitest';
import type { ConfirmPurchase, Product, Supplier } from '@garment/contracts';
import { TOKEN, addUser, paired, start, type Backend } from '../server';
import { pinned, tempDir } from '../helpers';
import { owner } from '../fixtures';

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
  for(const role of ['cashier','manager','staff'] as const){
    const user=await addUser(b,role);
    const stock=await user.as('GET','/inventory');
    expect(stock.status).toBe(200);
    expect(JSON.stringify(stock.body)).not.toMatch(/supplier|invoice|costPaise|batch|Trial Dealer/i);
    expect((await user.as('GET','/purchases')).status).toBe(403);
    expect((await user.as('GET','/purchases/'+made.body.id)).status).toBe(403);
    expect((await user.as('POST','/purchases',receipt)).status).toBe(403);
  }
  const admin=await addUser(b,'admin');
  expect((await admin.as('GET','/purchases')).status).toBe(200);
  expect((await b.desktop('GET','/inventory',undefined,TOKEN,'')).status).toBe(401);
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
