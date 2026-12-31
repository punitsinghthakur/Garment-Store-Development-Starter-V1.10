import {expect,test} from 'vitest';
import {addUser,paired,start,type Backend} from '../server';
import {seed} from '../stock-fixture';
import {pinned,tempDir} from '../helpers';

const profile=(name='Asha',phone='98765 43210',creditLimitPaise=0)=>({name,phone,address:'',note:'',creditLimitPaise});
async function shop() {
  const dir=tempDir(),b=await start(dir);
  const {first,receipt}=await seed(b);
  expect((await b.desktop('POST','/purchases',receipt)).status).toBe(201);
  const add=async(p=profile())=>(await b.desktop('POST','/customers',{requestId:crypto.randomUUID(),profile:p})).body;
  const credit=(customerId:string,creditPaise:number,cashPaise=0,extra={})=>({
    requestId:crypto.randomUUID(),lines:[{variantId:first.id,quantity:1,ratePaise:creditPaise+cashPaise}],
    payments:cashPaise?[{mode:'cash',amountPaise:cashPaise}]:[],customerId,creditPaise,...extra});
  const stock=()=>b.store.db.prepare('SELECT available_quantity FROM inventory_balances WHERE variant_id=?').pluck().get(first.id);
  return {dir,b,first,add,credit,stock,sell:(body:unknown)=>b.desktop('POST','/sales',body)};
}
const pay=(b:Backend,id:string,amountPaise:number,requestId:string=crypto.randomUUID())=>
  b.desktop('POST','/customers/'+id+'/payments',{requestId,amountPaise,mode:'cash',reference:''});
/** Journal, bills and allocations must tell the same balance, and every entry must balance. */
function reconcile(b:Backend,id:string,balance:number) {
  const db=b.store.db;
  expect(db.prepare("SELECT coalesce(sum(debit_paise-credit_paise),0) FROM journal_lines WHERE customer_id=? AND account='customer_receivable'").pluck().get(id)).toBe(balance);
  expect(db.prepare(`SELECT coalesce((SELECT sum(credit) FROM sale_customers WHERE customer_id=?),0)
    +coalesce((SELECT sum(amount) FROM customer_openings o WHERE customer_id=? AND NOT EXISTS(SELECT 1 FROM opening_voids v WHERE v.opening_id=o.id)),0)
    -coalesce((SELECT sum(amount) FROM customer_payments WHERE customer_id=?),0)`).pluck().get(id,id,id)).toBe(balance);
  expect(db.prepare(`SELECT p.id FROM customer_payments p WHERE p.amount!=(SELECT coalesce(sum(amount),0) FROM customer_allocations WHERE payment_id=p.id)
    +(SELECT coalesce(sum(amount),0) FROM opening_allocations WHERE payment_id=p.id)`).all()).toEqual([]);
  expect(db.prepare('SELECT entry_id FROM journal_lines GROUP BY entry_id HAVING sum(debit_paise)!=sum(credit_paise)').all()).toEqual([]);
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
}

test('part credit, collection settles the oldest bill first, excess refused, statement survives restart',async()=>{
  const {dir,b,add,credit,sell,stock}=await shop();
  const c=await add(profile('Asha','98765 43210',200000));
  const one=credit(c.id,60000,20000,{dueDate:'2099-01-01'}),sale=await sell(one);
  expect(sale.status).toBe(201);
  expect(sale.body).toMatchObject({customer:{name:'Asha'},creditPaise:60000,dueDate:'2099-01-01',totalPaise:80000});
  expect((await sell(one)).body).toEqual(sale.body);
  expect((await sell(credit(c.id,70000))).status).toBe(201);
  expect(stock()).toBe(8);
  reconcile(b,c.id,130000);
  const request=crypto.randomUUID();
  expect((await pay(b,c.id,65000,request)).body.balancePaise).toBe(65000);
  expect((await pay(b,c.id,65000,request)).body.balancePaise).toBe(65000);
  expect((await pay(b,c.id,64000,request)).status).toBe(409);
  expect((await pay(b,c.id,65001)).status).toBe(409);
  reconcile(b,c.id,65000);
  await b.close();
  const next=await start(dir);
  const d=(await next.desktop('GET','/customers/'+c.id)).body;
  expect(d.openBills).toMatchObject([{creditPaise:70000,balancePaise:65000}]);
  expect(d.statement.map((s:{balancePaise:number})=>s.balancePaise)).toEqual([65000,130000,60000]);
  expect(JSON.stringify(d)).not.toMatch(/cost|supplier|profit/i);
  expect((await pay(next,c.id,65000)).body.balancePaise).toBe(0);
  expect((await next.desktop('GET','/sales?q=asha')).body.total).toBe(2);
  expect((await next.desktop('GET','/sales?customer='+c.id)).body.items[0]).toMatchObject({customerName:'Asha',creditPaise:70000});
  expect(()=>next.store.db.exec('DELETE FROM customer_payments')).toThrow(/immutable/);
  reconcile(next,c.id,0);
});

test('credit needs an active customer within the limit; two counters cannot pass it together',async()=>{
  const {b,add,credit,sell,stock}=await shop();
  const c=await add(profile('Ravi','',100000)),none=await add(profile('Walk','',0));
  expect((await sell({...credit(c.id,60000),customerId:undefined})).status).toBe(400);
  expect((await sell({...credit(c.id,60000),creditPaise:undefined})).status).toBe(400);
  expect((await sell({...credit(c.id,60000),creditPaise:59999})).status).toBe(400);
  expect((await sell(credit(c.id,60000,0,{dueDate:'2020-01-01'}))).status).toBe(400);
  expect((await sell(credit(crypto.randomUUID(),60000))).status).toBe(404);
  expect((await sell(credit(none.id,60000))).status).toBe(409);
  const {phone}=await paired(b);
  const both=await Promise.all([sell(credit(c.id,60000)),pinned(phone,'POST','/sales',credit(c.id,60000))]);
  expect(both.map(r=>r.status).sort()).toEqual([201,409]);
  expect(stock()).toBe(9);
  reconcile(b,c.id,60000);
  const edit=(active:boolean,version:number)=>b.desktop('PUT','/customers/'+c.id,{version,active,profile:profile('Ravi','',100000)});
  expect((await edit(false,1)).status).toBe(409);
  // Only one of two simultaneous full collections can go through.
  expect((await Promise.all([pay(b,c.id,60000),pay(b,c.id,60000)])).map(r=>r.status).sort()).toEqual([201,409]);
  expect((await edit(false,1)).body.active).toBe(false);
  expect((await edit(true,1)).status).toBe(409);
  expect((await sell(credit(c.id,60000))).status).toBe(409);
  reconcile(b,c.id,0);
});

test('old balance is settled before newer bills, counts toward the limit and can be corrected only before a payment',async()=>{
  const {dir,b,add,credit,sell}=await shop();
  const c=await add(profile('Asha','98765 43210',150000)),cashier=await addUser(b,'cashier');
  expect((await sell(credit(c.id,60000))).status).toBe(201);
  const url='/customers/'+c.id+'/opening',body=(amountPaise:number,extra={})=>({requestId:crypto.randomUUID(),amountPaise,asOf:'2025-10-01',note:'Red book p.12',...extra});
  expect((await cashier.as('POST',url,body(500))).status).toBe(403);
  expect((await b.desktop('POST',url,body(500,{asOf:'2099-01-01'}))).status).toBe(400);
  const wrong=body(900000),saved=await b.desktop('POST',url,wrong);
  expect(saved.body.balancePaise).toBe(960000);
  expect((await b.desktop('POST',url,wrong)).body).toEqual(saved.body);
  expect((await b.desktop('POST',url,body(1000))).status).toBe(409);
  reconcile(b,c.id,960000);
  const undo={openingId:saved.body.id,reason:'Typed wrong'};
  expect((await cashier.as('POST',url+'/void',undo)).status).toBe(403);
  expect((await b.desktop('POST',url+'/void',{...undo,reason:' '})).status).toBe(400);
  expect((await b.desktop('POST',url+'/void',undo)).body.balancePaise).toBe(60000);
  expect((await b.desktop('POST',url+'/void',undo)).body.balancePaise).toBe(60000);
  reconcile(b,c.id,60000);
  const right=(await b.desktop('POST',url,body(90000))).body;
  expect((await sell(credit(c.id,1000))).status).toBe(409);
  expect((await pay(b,c.id,100000)).body.balancePaise).toBe(50000);
  expect((await b.desktop('POST',url+'/void',{openingId:right.id,reason:'Late'})).status).toBe(409);
  reconcile(b,c.id,50000);
  await b.close();
  const next=await start(dir),d=(await next.desktop('GET','/customers/'+c.id)).body;
  expect(d.hasOpening).toBe(true);
  expect(d.openBills).toMatchObject([{kind:'sale',creditPaise:60000,balancePaise:50000}]);
  expect(d.statement.map((s:{kind:string})=>s.kind)).toEqual(['payment','opening','void','opening','sale']);
  expect(d.statement.map((s:{balancePaise:number})=>s.balancePaise)).toEqual([50000,150000,60000,960000,60000]);
  expect(next.store.db.prepare("SELECT sum(credit_paise-debit_paise) FROM journal_lines WHERE account='opening_equity'").pluck().get()).toBe(90000);
  expect(()=>next.store.db.exec('DELETE FROM customer_openings')).toThrow(/immutable/);
});

test('failed collection leaves nothing behind',async()=>{
  const {b,add,credit,sell}=await shop();
  const c=await add(profile('Ravi','',100000));
  expect((await sell(credit(c.id,60000))).status).toBe(201);
  b.store.db.exec("CREATE TRIGGER fail BEFORE INSERT ON journal_lines WHEN NEW.credit_paise=60000 BEGIN SELECT RAISE(ABORT,'rollback'); END");
  expect((await pay(b,c.id,60000)).status).toBe(500);
  b.store.db.exec('DROP TRIGGER fail');
  expect(b.store.db.prepare('SELECT (SELECT count(*) FROM customer_payments)+(SELECT count(*) FROM customer_allocations)').pluck().get()).toBe(0);
  reconcile(b,c.id,60000);
});

test('cashier adds and collects but cannot grant credit; phone is unique; held bill keeps its customer',async()=>{
  const {b,first,credit}=await shop();
  const cashier=await addUser(b,'cashier'),staff=await addUser(b,'staff'),accountant=await addUser(b,'accountant');
  const body=(p:object)=>({requestId:crypto.randomUUID(),profile:p});
  expect((await staff.as('GET','/customers')).status).toBe(403);
  expect((await cashier.as('POST','/customers',body(profile('Asha','98765 43210',5000)))).status).toBe(403);
  const create=body(profile());
  const c=(await cashier.as('POST','/customers',create)).body;
  expect((await cashier.as('POST','/customers',create)).body.id).toBe(c.id);
  expect((await cashier.as('POST','/customers',body(profile('Other','+91-9876543210')))).status).toBe(409);
  expect((await cashier.as('GET','/customers?q=%2B91 98765')).body.total).toBe(0);
  expect((await cashier.as('GET','/customers?q=98765 43')).body.total).toBe(1);
  const update={version:1,active:true,profile:profile('Asha Devi','98765 43210',90000)};
  expect((await cashier.as('PUT','/customers/'+c.id,update)).status).toBe(403);
  expect((await accountant.as('PUT','/customers/'+c.id,update)).body).toMatchObject({name:'Asha Devi',creditLimitPaise:90000,version:2});
  const id=crypto.randomUUID();
  const hold={requestId:id,version:0,lines:[{variantId:first.id,quantity:1,ratePaise:80000}],customerId:c.id};
  expect((await cashier.as('PUT','/sales/held/'+id,hold)).status).toBe(200);
  expect((await cashier.as('GET','/sales/held')).body[0].customerName).toBe('Asha Devi');
  expect((await cashier.as('GET','/sales/held/'+id)).body.customer).toMatchObject({id:c.id,creditLimitPaise:90000});
  expect((await cashier.as('POST','/sales',{...credit(c.id,80000),held:{id,version:1}})).status).toBe(201);
  expect((await cashier.as('GET','/customers?status=due')).body.items).toMatchObject([{balancePaise:80000,overdue:false}]);
  expect((await cashier.as('POST','/customers/'+c.id+'/payments',{requestId:crypto.randomUUID(),amountPaise:80000,mode:'upi',reference:'T1'})).status).toBe(201);
  expect((await b.desktop('GET','/customers?status=due')).body.total).toBe(0);
});
