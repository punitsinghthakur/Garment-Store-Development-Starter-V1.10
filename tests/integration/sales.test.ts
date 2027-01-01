import {expect,test} from 'vitest';
import {addUser,paired,start} from '../server';
import {seed} from '../stock-fixture';
import {pinned,tempDir} from '../helpers';

async function shop() {
  const dir=tempDir(),b=await start(dir);
  const {first,second,receipt}=await seed(b);
  expect((await b.desktop('POST','/purchases',receipt)).status).toBe(201);
  const db=b.store.db;
  const bill=(quantity=1,ratePaise=80000)=>({
    requestId:crypto.randomUUID(),lines:[{variantId:first.id,quantity,ratePaise}],
    payments:[{mode:'cash',amountPaise:quantity*ratePaise}]
  });
  const sell=(body:unknown)=>b.desktop('POST','/sales',body);
  const stock=()=>db.prepare('SELECT available_quantity FROM inventory_balances WHERE variant_id=?').pluck().get(first.id);
  return {dir,b,first,second,receipt,db,bill,sell,stock};
}

test('FIFO uses two batches then surplus, weighted cost survives a later count',async()=>{
  const {b,db,first,receipt,bill,sell,stock}=await shop();
  expect((await b.desktop('POST','/purchases',{...receipt,requestId:crypto.randomUUID(),invoiceNumber:'SECOND',
    lines:[{variantId:first.id,quantity:10,unitCostPaise:70000}]})).status).toBe(201);
  const path='/inventory/'+first.id+'/count';
  const adjust=async(counted:number)=>{
    const {available,revision}=(await b.desktop('GET',path)).body;
    const r=await b.desktop('POST',path,{expected:available,counted,revision,requestId:crypto.randomUUID(),reason:'Recount'});
    expect(r.status).toBe(201);
  };
  await adjust(22);
  expect((await sell(bill(21))).status).toBe(201);
  expect(stock()).toBe(1);
  expect(db.prepare('SELECT quantity FROM sale_allocations ORDER BY origin_id').pluck().all()).toEqual([10,10,1]);
  expect(db.prepare('SELECT cost FROM sale_lines').pluck().get()).toBe(1260000);
  await adjust(0);
  expect(db.prepare('SELECT value_delta FROM physical_counts ORDER BY rowid DESC LIMIT 1').pluck().get()).toBe(-60000);
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
});

test('history is scoped to the cashier, admin can reprint by ID without repeating the sale',async()=>{
  const {b,bill,stock,db}=await shop();
  const cashier=await addUser(b,'cashier'),manager=await addUser(b,'manager');
  const sale=(await cashier.as('POST','/sales',bill())).body;
  const url='/sales/'+sale.id;
  expect((await manager.as('GET','/sales')).body.total).toBe(0);
  expect((await manager.as('GET',url)).status).toBe(404);
  expect((await cashier.as('GET','/sales?q='+encodeURIComponent(sale.invoiceNumber))).body.total).toBe(1);
  expect((await b.desktop('GET',url)).body.receipt).toEqual(sale);
  const dispatch:import('@garment/contracts').PrintDispatch[]=[];
  b.prints.attach(['P'],job=>dispatch.push(job));
  const post=(body:unknown)=>cashier.as('POST',url+'/print',body);
  const first={requestId:crypto.randomUUID(),printer:'P',paper:'80mm',previousId:null};
  expect((await manager.as('POST',url+'/print',first)).status).toBe(404);
  expect((await post({...first,receipt:sale})).status).toBe(400);
  const job=(await post(first)).body;
  expect(job.status).toBe('printing');
  expect((await post(first)).body.id).toBe(job.id);
  expect(dispatch).toHaveLength(1);
  expect(dispatch[0]).toMatchObject({receipt:sale,copy:false});
  expect((await b.desktop('GET','/print-jobs')).body).toHaveLength(0);
  expect((await b.desktop('POST','/print-jobs/'+job.id+'/retry',{confirmDuplicate:true})).status).toBe(404);
  const next={...first,requestId:crypto.randomUUID(),previousId:job.id};
  expect((await post({...next,confirmDuplicate:true})).status).toBe(409);
  b.prints.result(job.id,1,'unknown','No response');
  expect((await post(next)).status).toBe(409);
  const copy={...next,confirmDuplicate:true};
  const second=await b.desktop('POST',url+'/print',copy);
  expect(second.status).toBe(201);
  expect(dispatch[1]).toMatchObject({receipt:sale,copy:true});
  b.prints.result(second.body.id,1,'accepted',null);
  expect((await post({...copy,requestId:crypto.randomUUID()})).status).toBe(409);
  expect(stock()).toBe(9);
  expect(db.prepare('SELECT count(*) FROM sale_payments').pluck().get()).toBe(1);
});

test('paired billing client requests a desktop PDF from the persisted sale without another stock write',async()=>{
  const {b,bill,sell,stock}=await shop();
  const sale=(await sell(bill())).body;
  const {phone}=await paired(b);
  const url='/sales/'+sale.id;
  expect((await pinned(phone,'GET',url)).body.receipt).toEqual(sale);
  const jobs:import('@garment/contracts').PrintDispatch[]=[];
  b.prints.attach(['Save as PDF file'],job=>jobs.push(job));
  const request={printer:'Save as PDF file',paper:'A4',previousId:null,requestId:crypto.randomUUID()};
  const job=await pinned(phone,'POST',url+'/print',request);
  expect(job.status).toBe(201);
  expect(jobs).toHaveLength(1);
  expect(jobs[0]).toMatchObject({receipt:sale,paper:'A4',copy:false});
  b.prints.result(job.body.id,1,'accepted',null);
  expect((await pinned(phone,'GET',url)).body.job.status).toBe('accepted');
  expect(stock()).toBe(9);
});

test('provisional inventory cannot generate a final cost snapshot',async()=>{
  const {b,receipt,bill,sell,stock}=await shop();
  expect((await b.desktop('POST','/purchases',{...receipt,requestId:crypto.randomUUID(),
    invoiceLater:true,invoiceNumber:'GRN-PENDING'})).status).toBe(201);
  expect((await sell(bill())).status).toBe(409);
  expect(stock()).toBe(20);
});

test('four pieces, two prices for one SKU, discounts, split tender and replay after restart',async()=>{
  const {dir,b,first,second,db,bill,sell,stock}=await shop();
  const sale={requestId:crypto.randomUUID(),lines:[
    ...bill(1,70000).lines,...bill(1,90000).lines,
    {variantId:second.id,quantity:2,ratePaise:80000,discountPaise:1000}
  ],billDiscountPaise:1001,payments:[
    {mode:'cash',amountPaise:100000},{mode:'upi',amountPaise:200000},{mode:'card',amountPaise:17999}
  ]};
  const [a,retry]=await Promise.all([sell(sale),sell(sale)]);
  expect(a.status).toBe(201);
  expect(retry.body).toEqual(a.body);
  expect(a.body.totalPaise).toBe(317999);
  expect(a.body.lines.map((l:{billDiscountPaise:number})=>l.billDiscountPaise)).toEqual([219,283,499]);
  expect(a.body.lines[0]).toMatchObject({suggestedPaise:80000,ratePaise:70000,sku:'TRIAL-L'});
  expect(JSON.stringify(a.body)).not.toMatch(/cost|floor|supplier|profit/i);
  expect(stock()).toBe(8);
  expect(db.prepare('SELECT sum(cost) FROM sale_lines').pluck().get()).toBe(220000);
  expect(db.prepare('SELECT sum(amount) FROM sale_payments').pluck().get()).toBe(317999);
  expect(db.prepare('SELECT count(*) FROM sale_outbox').pluck().get()).toBe(1);
  expect(db.prepare('SELECT entry_id FROM journal_lines GROUP BY entry_id HAVING sum(debit_paise)!=sum(credit_paise)').all()).toEqual([]);
  expect(()=>db.exec('DELETE FROM sale_lines')).toThrow(/immutable/);
  expect((await sell({...sale,billDiscountPaise:1000})).status).toBe(409);
  await b.desktop('PUT','/variants/'+first.id,{version:first.version,sku:'UPDATED-L',active:true});
  await b.close();
  const next=await start(dir);
  expect((await next.desktop('POST','/sales',sale)).body).toEqual(a.body);
});

test('paired device and desktop compete for last sellable piece, held stock stays reserved',async()=>{
  const {b,db,first,bill,sell,stock}=await shop();
  const {phone}=await paired(b);
  const path='/inventory/'+first.id;
  const revision=(await b.desktop('GET','/inventory?q=TRIAL-L')).body.items[0].movementRevision;
  expect((await b.desktop('POST',path+'/transfer',{requestId:crypto.randomUUID(),revision,
    from:'available',to:'reserved',quantity:9,reason:'Hold'})).status).toBe(201);
  const results=await Promise.all([sell(bill()),pinned(phone,'POST','/sales',bill())]);
  expect(results.map(r=>r.status).sort()).toEqual([201,409]);
  expect(stock()).toBe(0);
  expect(db.prepare('SELECT reserved,onsite FROM stock_states WHERE variant_id=?').get(first.id)).toEqual({reserved:9,onsite:9});
  expect(db.prepare('SELECT count(*) FROM sales').pluck().get()).toBe(1);
});

test('failed second line and failed outbox undo stock, journal, payments and sequence',async()=>{
  const {db,bill,sell,stock}=await shop();
  const duplicate={...bill(11),lines:[...bill(6).lines,...bill(5).lines]};
  expect((await sell(duplicate)).status).toBe(409);
  const input=bill(2);
  db.exec("CREATE TRIGGER sale_failure BEFORE INSERT ON sale_outbox BEGIN SELECT RAISE(ABORT,'rollback'); END");
  expect((await sell(input)).status).toBe(500);
  expect(stock()).toBe(10);
  for(const t of ['sales','sale_lines','sale_payments','sale_allocations'])
    expect(db.prepare('SELECT count(*) FROM '+t).pluck().get()).toBe(0);
  expect(db.prepare("SELECT count(*) FROM journal_entries WHERE source_type='sale'").pluck().get()).toBe(0);
  db.exec('DROP TRIGGER sale_failure');
  expect((await sell(input)).body.invoiceNumber).toMatch(/000001$/);
  expect((await sell(bill(8))).status).toBe(201);
  expect(db.prepare('SELECT sum(cost) FROM sale_lines').pluck().get()).toBe(500000);
});

test('permissions, price policy and payment errors leave inventory unchanged',async()=>{
  const {b,db,first,bill,sell,stock}=await shop();
  const staff=await addUser(b,'staff'),cashier=await addUser(b,'cashier');
  expect((await staff.as('POST','/sales',bill())).status).toBe(403);
  expect((await sell({...bill(),payments:bill(2).payments})).status).toBe(400);
  expect((await sell({...bill(),invoiceNumber:'FORGED'})).status).toBe(400);
  const why=async(body:unknown)=>{const r=await sell(body);expect(r.status).toBe(409);return r.body.message;};
  const {sku}=(await b.desktop('GET','/variants?q=&page=0')).body.items.find((v:{id:string})=>v.id===first.id);
  expect(await why(bill(1,100001))).toBe('Above MRP: '+sku);
  // Below cost and below floor read the same to a cashier, who learns neither.
  expect(await why(bill(1,49999))).toBe('Below cost: '+sku);
  const low=await cashier.as('POST','/sales',{...bill(1,49999),lowPrice:'cost'});
  expect([low.status,low.body.message]).toEqual([409,'Below the allowed price: '+sku]);
  expect(await why(bill(11))).toBe('Not enough stock: '+sku);
  db.prepare('UPDATE variants SET floor_paise=70000 WHERE id=?').run(first.id);
  expect(await why({...bill(),billDiscountPaise:10001,payments:bill(1,69999).payments})).toBe('Below the allowed price: '+sku);
  expect((await cashier.as('GET','/variants?q=&page=0')).body.items.some((v:object)=>'floorPaise' in v)).toBe(false);
  db.exec('UPDATE stores SET gst_registered=1');
  expect((await sell(bill())).status).toBe(409);
  db.exec('UPDATE stores SET gst_registered=0');
  expect(stock()).toBe(10);
  const result=await cashier.as('POST','/sales',bill());
  expect(result.status).toBe(201);
  expect(JSON.stringify(result.body)).not.toMatch(/cost|supplier|floor|profit/i);
});

test('a price below the lowest price is accepted in the bill by those who manage prices, below cost by an administrator',async()=>{
  const {b,db,first,bill,sell,stock}=await shop();
  const cashier=await addUser(b,'cashier'),manager=await addUser(b,'manager');
  db.prepare('UPDATE variants SET floor_paise=70000 WHERE id=?').run(first.id);
  const at=(rate:number,lowPrice?:string)=>({...bill(1,rate),...(lowPrice&&{lowPrice})});
  expect((await cashier.as('POST','/sales',at(65000,'floor'))).status).toBe(409);
  expect((await sell(at(65000,'anything'))).status).toBe(400);
  const request=at(65000,'floor'),sale=await manager.as('POST','/sales',request);
  expect(sale.status).toBe(201);
  expect(sale.body.totalPaise).toBe(65000);
  expect((await manager.as('POST','/sales',request)).body).toEqual(sale.body);
  const loss=await manager.as('POST','/sales',at(40000,'cost'));
  expect([loss.status,loss.body.message]).toEqual([409,expect.stringMatching(/^Below the allowed price: /)]);
  expect((await sell(at(40000,'floor'))).body.message).toMatch(/^Below cost: /);
  expect(stock()).toBe(9);
  expect((await sell(at(40000,'cost'))).status).toBe(201);
  expect(stock()).toBe(8);
  expect((await sell(at(100001,'cost'))).body.message).toMatch(/^Above MRP/);
  const log=db.prepare("SELECT detail FROM audit_logs WHERE action='sale.price.exception' ORDER BY rowid").pluck().all().map(x=>JSON.parse(x as string));
  expect(log).toMatchObject([{belowFloor:[{floorPaise:70000,soldPaise:65000}],belowCost:[]},{belowFloor:[{soldPaise:40000}],belowCost:[expect.any(String)]}]);
  expect(db.prepare('SELECT floor_paise FROM variants WHERE id=?').pluck().get(first.id)).toBe(70000);
});

const holdOf=(sale:{requestId:string;lines:unknown[]},label='Blue bag',version=0)=>
  ({requestId:sale.requestId,lines:sale.lines,label,version});

test('held bill survives restart, leaves stock and money alone, and becomes one sale',async()=>{
  const {dir,b,db,first,bill,stock}=await shop();
  const cart=bill(3,75000),url='/sales/held/'+cart.requestId;
  expect((await b.desktop('PUT',url,holdOf(cart))).body).toEqual({id:cart.requestId,version:1});
  expect((await b.desktop('PUT',url,holdOf(cart))).body.version).toBe(1);
  expect(stock()).toBe(10);
  for(const t of ['sales','sale_payments','sale_outbox'])expect(db.prepare('SELECT count(*) FROM '+t).pluck().get()).toBe(0);
  await b.close();
  const next=await start(dir);
  expect((await next.desktop('GET','/sales/held')).body).toMatchObject([{label:'Blue bag',pieces:3,totalPaise:225000,version:1}]);
  const detail=(await next.desktop('GET',url)).body;
  expect(detail.lines).toMatchObject([{quantity:3,ratePaise:75000,item:{id:first.id,sku:'TRIAL-L',stock:10}}]);
  expect(JSON.stringify(detail)).not.toMatch(/cost|supplier|floor|profit/i);
  const held={id:detail.id,version:detail.version};
  const one={...bill(3,75000),held},two={...bill(3,75000),held};
  const results=await Promise.all([next.desktop('POST','/sales',one),next.desktop('POST','/sales',two)]);
  expect(results.map(r=>r.status).sort()).toEqual([201,409]);
  const won=results[0].status===201?one:two;
  expect((await next.desktop('POST','/sales',won)).status).toBe(201);
  expect(next.store.db.prepare('SELECT available_quantity FROM inventory_balances WHERE variant_id=?').pluck().get(first.id)).toBe(7);
  expect((await next.desktop('GET','/sales/held')).body).toEqual([]);
  expect((await next.desktop('GET',url)).status).toBe(404);
  expect((await next.desktop('PUT',url,holdOf(cart))).status).toBe(409);
  expect((await next.desktop('POST',url+'/discard',{version:1})).status).toBe(409);
  expect(next.store.db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
});

test('a cart whose hold answer was lost can still be sold once, and a refused sale leaves the bill held',async()=>{
  const {b,bill,sell,stock}=await shop();
  const cart=bill(2),url='/sales/held/'+cart.requestId;
  expect((await b.desktop('PUT',url,holdOf(cart))).status).toBe(200);
  expect((await sell({...bill(11),held:{id:cart.requestId,version:1}})).status).toBe(409);
  expect((await b.desktop('GET','/sales/held')).body).toHaveLength(1);
  expect((await sell(cart)).status).toBe(201);
  expect((await b.desktop('GET','/sales/held')).body).toEqual([]);
  expect((await sell({...bill(2),held:{id:cart.requestId,version:1}})).status).toBe(409);
  const sold=bill();
  expect((await sell(sold)).status).toBe(201);
  expect((await b.desktop('PUT','/sales/held/'+sold.requestId,holdOf(sold))).status).toBe(409);
  expect(stock()).toBe(7);
});

test('held bills belong to their cashier, and a stale copy cannot overwrite, sell or discard a newer one',async()=>{
  const {b,bill,sell,stock}=await shop();
  const cashier=await addUser(b,'cashier'),manager=await addUser(b,'manager'),staff=await addUser(b,'staff');
  const cart=bill(1),url='/sales/held/'+cart.requestId;
  expect((await staff.as('PUT',url,holdOf(cart))).status).toBe(403);
  expect((await cashier.as('PUT',url,{...holdOf(cart),payments:cart.payments})).status).toBe(400);
  expect((await cashier.as('PUT',url,{...holdOf(cart),billDiscountPaise:80000})).status).toBe(400);
  expect((await cashier.as('PUT','/sales/held/'+crypto.randomUUID(),holdOf(cart))).status).toBe(409);
  expect((await cashier.as('PUT',url,holdOf(cart))).status).toBe(200);
  expect((await manager.as('GET','/sales/held')).body).toEqual([]);
  expect((await manager.as('GET',url)).status).toBe(404);
  expect((await manager.as('POST',url+'/discard',{version:1})).status).toBe(404);
  expect((await manager.as('PUT',url,holdOf(bill(),'Taken',1))).status).toBe(409);
  expect((await manager.as('POST','/sales',{...bill(),held:{id:cart.requestId,version:1}})).status).toBe(409);
  // The owner resumes it and holds it again with two pieces; the cashier still has the first copy.
  expect((await b.desktop('GET','/sales/held')).body).toHaveLength(1);
  expect((await b.desktop('PUT',url,holdOf(bill(2),'Two',1))).body.version).toBe(2);
  expect((await cashier.as('PUT',url,holdOf(bill(3),'Old',1))).status).toBe(409);
  expect((await cashier.as('POST','/sales',cart)).status).toBe(409);
  expect((await cashier.as('POST',url+'/discard',{version:1})).status).toBe(409);
  expect((await cashier.as('GET','/sales/held')).body).toMatchObject([{label:'Two',pieces:2,version:2}]);
  expect((await cashier.as('POST',url+'/discard',{version:2})).status).toBe(201);
  expect((await cashier.as('POST',url+'/discard',{version:2})).status).toBe(201);
  expect((await sell({...bill(2),held:{id:cart.requestId,version:2}})).status).toBe(409);
  expect(stock()).toBe(10);
});
