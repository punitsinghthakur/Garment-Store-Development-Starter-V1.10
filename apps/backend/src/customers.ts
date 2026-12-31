import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import type { z } from 'zod';
import { CUSTOMER_PAGE_SIZE, type CollectPayment, type ConfirmSale, type Customer, type CustomerDetails, type CustomerPage,
  type CustomerProfile, type OpeningBalance, type createCustomerSchema, type customerQuery, type voidOpeningSchema, type updateCustomerSchema } from '@garment/contracts';
import type { Store } from './store';

export const customerMigration=`
CREATE TABLE customers (
  id TEXT PRIMARY KEY,store_id TEXT NOT NULL REFERENCES stores(id),request_id TEXT NOT NULL,request_hash TEXT NOT NULL,
  name TEXT NOT NULL CHECK(length(trim(name))>0),phone TEXT NOT NULL,phone_key TEXT NOT NULL,address TEXT NOT NULL,note TEXT NOT NULL,
  credit_limit INTEGER NOT NULL CHECK(credit_limit>=0),active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  version INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,UNIQUE(store_id,request_id)
) STRICT;
CREATE UNIQUE INDEX customer_phone ON customers(store_id,phone_key) WHERE phone_key<>'';
CREATE INDEX customer_name ON customers(store_id,active,name COLLATE NOCASE);
ALTER TABLE journal_lines ADD COLUMN customer_id TEXT REFERENCES customers(id);
CREATE INDEX customer_statement ON journal_lines(customer_id,account,id) WHERE customer_id IS NOT NULL;
ALTER TABLE held_sales ADD COLUMN customer_id TEXT REFERENCES customers(id);
CREATE TABLE sale_customers (
  sale_id TEXT PRIMARY KEY REFERENCES sales(id),customer_id TEXT NOT NULL REFERENCES customers(id),
  credit INTEGER NOT NULL CHECK(credit>=0),due_date TEXT,CHECK(due_date IS NULL OR credit>0)
) STRICT;
CREATE INDEX customer_sales ON sale_customers(customer_id);
CREATE TABLE customer_payments (
  id TEXT PRIMARY KEY,store_id TEXT NOT NULL REFERENCES stores(id),customer_id TEXT NOT NULL REFERENCES customers(id),
  request_id TEXT NOT NULL,request_hash TEXT NOT NULL,amount INTEGER NOT NULL CHECK(amount>0),
  mode TEXT NOT NULL CHECK(mode IN ('cash','upi','card','bank')),reference TEXT NOT NULL,at TEXT NOT NULL,actor TEXT NOT NULL,
  UNIQUE(store_id,request_id)
) STRICT;
CREATE TABLE customer_allocations (
  payment_id TEXT NOT NULL REFERENCES customer_payments(id),sale_id TEXT NOT NULL REFERENCES sale_customers(sale_id),
  amount INTEGER NOT NULL CHECK(amount>0),PRIMARY KEY(payment_id,sale_id)
) STRICT;
CREATE INDEX allocation_sale ON customer_allocations(sale_id);
`+['sale_customers','customer_payments','customer_allocations'].map(table=>`
CREATE TRIGGER ${table}_no_update BEFORE UPDATE ON ${table} BEGIN SELECT RAISE(ABORT,'immutable customer record'); END;
CREATE TRIGGER ${table}_no_delete BEFORE DELETE ON ${table} BEGIN SELECT RAISE(ABORT,'immutable customer record'); END;
`).join('');

export const openingMigration=`
CREATE TABLE customer_openings (
  id TEXT PRIMARY KEY,store_id TEXT NOT NULL REFERENCES stores(id),customer_id TEXT NOT NULL REFERENCES customers(id),
  request_id TEXT NOT NULL,request_hash TEXT NOT NULL,amount INTEGER NOT NULL CHECK(amount>0),as_of TEXT NOT NULL,
  note TEXT NOT NULL,at TEXT NOT NULL,actor TEXT NOT NULL,UNIQUE(store_id,request_id)
) STRICT;
CREATE INDEX opening_customer ON customer_openings(customer_id);
CREATE TABLE opening_voids (
  opening_id TEXT PRIMARY KEY REFERENCES customer_openings(id),reason TEXT NOT NULL CHECK(length(trim(reason))>0),
  at TEXT NOT NULL,actor TEXT NOT NULL
) STRICT;
CREATE TABLE opening_allocations (
  payment_id TEXT NOT NULL REFERENCES customer_payments(id),opening_id TEXT NOT NULL REFERENCES customer_openings(id),
  amount INTEGER NOT NULL CHECK(amount>0),PRIMARY KEY(payment_id,opening_id)
) STRICT;
CREATE INDEX opening_paid ON opening_allocations(opening_id);
`+['customer_openings','opening_voids','opening_allocations'].map(table=>`
CREATE TRIGGER ${table}_no_update BEFORE UPDATE ON ${table} BEGIN SELECT RAISE(ABORT,'immutable customer record'); END;
CREATE TRIGGER ${table}_no_delete BEFORE DELETE ON ${table} BEGIN SELECT RAISE(ABORT,'immutable customer record'); END;
`).join('');

const today=()=>new Date(Date.now()+330*60_000).toISOString().slice(0,10);
const phoneKey=(phone:string)=>phone.replace(/\D/g,'').slice(-10);
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const BALANCE=`coalesce((SELECT sum(l.debit_paise-l.credit_paise) FROM journal_lines l
  WHERE l.customer_id=c.id AND l.account='customer_receivable'),0)`;
const LEFT=`(sc.credit-coalesce((SELECT sum(a.amount) FROM customer_allocations a WHERE a.sale_id=sc.sale_id),0))`;
const SELECT=`SELECT c.id,c.name,c.phone,c.address,c.note,c.credit_limit AS creditLimitPaise,c.active,c.version,${BALANCE} AS balancePaise,
  EXISTS(SELECT 1 FROM sale_customers sc WHERE sc.customer_id=c.id AND sc.due_date<? AND ${LEFT}>0) AS overdue FROM customers c`;
type Row=Omit<Customer,'active'|'overdue'>&{active:number;overdue:number};
const dto=(r:Row):Customer=>({...r,active:!!r.active,overdue:!!r.overdue});

export function getCustomer(store:Store,shop:string,id:string):Customer {
  const row=store.db.prepare(SELECT+' WHERE c.store_id=? AND c.id=?').get(today(),shop,id) as Row|undefined;
  if(!row) throw new NotFoundException('Customer not found');
  return dto(row);
}

export function listCustomers(store:Store,shop:string,q:z.infer<typeof customerQuery>):CustomerPage {
  const digits=q.q.replace(/[\s+-]/g,'');
  const phone=/^\d+$/.test(digits)?digits.slice(-10):'';
  const where=` WHERE c.store_id=? AND ${q.status==='archived'?'c.active=0':q.status==='due'?BALANCE+'>0':'c.active=1'}
    AND (instr(lower(c.name),lower(?))>0 OR (?<>'' AND instr(c.phone_key,?)>0))`;
  const args=[shop,q.q,phone,phone];
  const total=store.db.prepare('SELECT count(*) FROM customers c'+where).pluck().get(...args) as number;
  const items=(store.db.prepare(SELECT+where+' ORDER BY c.name COLLATE NOCASE,c.id LIMIT ? OFFSET ?')
    .all(today(),...args,CUSTOMER_PAGE_SIZE,q.page*CUSTOMER_PAGE_SIZE) as Row[]).map(dto);
  return {items,total};
}

function checkPhone(store:Store,shop:string,phone:string,except:string) {
  const key=phoneKey(phone);
  if(key&&store.db.prepare('SELECT 1 FROM customers WHERE store_id=? AND phone_key=? AND id<>?').get(shop,key,except))
    throw new ConflictException('A customer with this phone number is already saved');
  return key;
}

export function createCustomer(store:Store,shop:string,input:z.infer<typeof createCustomerSchema>,canLimit:boolean,actor:string):Customer {
  const p=input.profile,digest=hash(p);
  const result=store.db.transaction(()=>{
    const old=store.db.prepare('SELECT id,request_hash FROM customers WHERE store_id=? AND request_id=?')
      .get(shop,input.requestId) as {id:string;request_hash:string}|undefined;
    if(old) {
      if(old.request_hash!==digest) throw new ConflictException('This customer was already saved with different details; open it from the list');
      return {id:old.id,created:false};
    }
    if(p.creditLimitPaise&&!canLimit) throw new ForbiddenException('You cannot set a credit limit');
    const id=randomUUID(),at=new Date().toISOString(),key=checkPhone(store,shop,p.phone,'');
    store.db.prepare(`INSERT INTO customers(id,store_id,request_id,request_hash,name,phone,phone_key,address,note,credit_limit,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(id,shop,input.requestId,digest,p.name,p.phone,key,p.address,p.note,p.creditLimitPaise,at,at);
    store.audit(actor,'customer.create',JSON.stringify({id,creditLimitPaise:p.creditLimitPaise}));
    return {id,created:true};
  }).immediate();
  if(result.created) store.bump();
  return getCustomer(store,shop,result.id);
}

export function updateCustomer(store:Store,shop:string,id:string,input:z.infer<typeof updateCustomerSchema>,canLimit:boolean,actor:string):Customer {
  const p:CustomerProfile=input.profile;
  store.db.transaction(()=>{
    const old=getCustomer(store,shop,id);
    if(old.version!==input.version) throw new ConflictException('This was changed by someone else; open it again');
    if(p.creditLimitPaise!==old.creditLimitPaise&&!canLimit) throw new ForbiddenException('You cannot set a credit limit');
    if(old.active&&!input.active&&old.balancePaise) throw new ConflictException('Collect the balance before archiving this customer');
    const key=checkPhone(store,shop,p.phone,id);
    store.db.prepare(`UPDATE customers SET name=?,phone=?,phone_key=?,address=?,note=?,credit_limit=?,active=?,version=version+1,updated_at=? WHERE id=?`)
      .run(p.name,p.phone,key,p.address,p.note,p.creditLimitPaise,Number(input.active),new Date().toISOString(),id);
    store.audit(actor,'customer.update',JSON.stringify({id,active:input.active,
      ...(p.creditLimitPaise!==old.creditLimitPaise&&{creditLimitPaise:[old.creditLimitPaise,p.creditLimitPaise]})}));
  }).immediate();
  store.bump();
  return getCustomer(store,shop,id);
}

export const STATEMENT_SIZE=30;
export function customerDetails(store:Store,shop:string,id:string,page:number):CustomerDetails {
  const customer=getCustomer(store,shop,id),now=today();
  const openBills=openCredit(store,id)
    .map(b=>({...b,overdue:!!b.dueDate&&b.dueDate<now}));
  const statement=store.db.prepare(`SELECT l.id,e.at,CASE e.source_type WHEN 'sale' THEN 'sale' WHEN 'customer_opening' THEN 'opening'
    WHEN 'customer_opening_void' THEN 'void' ELSE 'payment' END AS kind,
    coalesce(s.invoice_number,o.note,x.reason,p.mode||CASE WHEN p.reference='' THEN '' ELSE ' · '||p.reference END,'') AS reference,
    l.debit_paise AS debitPaise,l.credit_paise AS creditPaise,sum(l.debit_paise-l.credit_paise) OVER (ORDER BY l.id) AS balancePaise
    FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id
    LEFT JOIN sales s ON e.source_type='sale' AND s.id=e.source_id
    LEFT JOIN customer_payments p ON e.source_type='customer_payment' AND p.id=e.source_id
    LEFT JOIN customer_openings o ON e.source_type='customer_opening' AND o.id=e.source_id
    LEFT JOIN opening_voids x ON e.source_type='customer_opening_void' AND x.opening_id=e.source_id
    WHERE l.customer_id=? AND l.account='customer_receivable' ORDER BY l.id DESC LIMIT ? OFFSET ?`)
    .all(id,STATEMENT_SIZE,page*STATEMENT_SIZE) as CustomerDetails['statement'];
  const statementTotal=store.db.prepare("SELECT count(*) FROM journal_lines WHERE customer_id=? AND account='customer_receivable'").pluck().get(id) as number;
  return {customer,hasOpening:!!liveOpening(store,id),openBills,statement,statementTotal};
}
type Opening={id:string;amount:number;as_of:string;note:string;paid:number};
const liveOpening=(store:Store,customer:string)=>store.db.prepare(`SELECT o.id,o.amount,o.as_of,o.note,
  coalesce((SELECT sum(a.amount) FROM opening_allocations a WHERE a.opening_id=o.id),0) AS paid FROM customer_openings o
  WHERE o.customer_id=? AND NOT EXISTS(SELECT 1 FROM opening_voids v WHERE v.opening_id=o.id)`).get(customer) as Opening|undefined;
type OpenBill=Omit<CustomerDetails['openBills'][number],'overdue'>;
/** Everything still owed in the order it is settled: the old book balance, then bills from the oldest. */
function openCredit(store:Store,customer:string):OpenBill[] {
  const old=liveOpening(store,customer),bills=openSales(store,customer);
  return old&&old.amount>old.paid?[{kind:'opening',id:old.id,invoiceNumber:old.note,at:old.as_of,dueDate:null,creditPaise:old.amount,balancePaise:old.amount-old.paid},...bills]:bills;
}
const openSales=(store:Store,customer:string)=>store.db.prepare(`SELECT 'sale' AS kind,s.id,s.invoice_number AS invoiceNumber,s.at,sc.due_date AS dueDate,
  sc.credit AS creditPaise,${LEFT} AS balancePaise FROM sale_customers sc JOIN sales s ON s.id=sc.sale_id
  WHERE sc.customer_id=? AND ${LEFT}>0 ORDER BY s.rowid`).all(customer) as OpenBill[];

/** Money received later against credit. It settles the oldest bills first and can never exceed what is owed. */
export function collect(store:Store,shop:string,id:string,input:CollectPayment,actor:string):{id:string;balancePaise:number} {
  const db=store.db,digest=hash([id,input.amountPaise,input.mode,input.reference]);
  const result=db.transaction(()=>{
    const customer=getCustomer(store,shop,id);
    const prior=db.prepare('SELECT id,request_hash FROM customer_payments WHERE store_id=? AND request_id=?')
      .get(shop,input.requestId) as {id:string;request_hash:string}|undefined;
    if(prior) {
      if(prior.request_hash!==digest) throw new ConflictException('Payment request already used');
      return {id:prior.id,created:false};
    }
    if(input.amountPaise>customer.balancePaise) throw new ConflictException('Payment is more than the balance');
    const payment=randomUUID(),entry=randomUUID(),at=new Date().toISOString();
    db.prepare('INSERT INTO customer_payments VALUES(?,?,?,?,?,?,?,?,?,?)')
      .run(payment,shop,id,input.requestId,digest,input.amountPaise,input.mode,input.reference,at,actor);
    let left=input.amountPaise;
    for(const bill of openCredit(store,id)) {
      if(!left) break;
      const n=Math.min(left,bill.balancePaise);
      db.prepare(`INSERT INTO ${bill.kind==='opening'?'opening_allocations':'customer_allocations'} VALUES(?,?,?)`).run(payment,bill.id,n);
      left-=n;
    }
    if(left) throw new ConflictException('Customer balance does not match the bills');
    db.prepare("INSERT INTO journal_entries VALUES(?,?,'customer_payment',?,?,?)").run(entry,shop,payment,at,actor);
    db.prepare('INSERT INTO journal_lines(entry_id,account,debit_paise,credit_paise) VALUES(?,?,?,0)')
      .run(entry,input.mode==='cash'?'cash':'bank',input.amountPaise);
    db.prepare("INSERT INTO journal_lines(entry_id,account,customer_id,debit_paise,credit_paise) VALUES(?,'customer_receivable',?,0,?)")
      .run(entry,id,input.amountPaise);
    store.audit(actor,'customer.payment',JSON.stringify({id:payment,customerId:id}));
    return {id:payment,created:true};
  }).immediate();
  if(result.created) store.bump();
  return {id:result.id,balancePaise:getCustomer(store,shop,id).balancePaise};
}

/** The balance from the old book. It adds to what is owed without a sale, so it posts against opening equity, not income. */
export function addOpening(store:Store,shop:string,id:string,input:OpeningBalance,actor:string):{id:string;balancePaise:number} {
  const db=store.db,digest=hash([id,input.amountPaise,input.asOf,input.note]);
  const result=db.transaction(()=>{
    const customer=getCustomer(store,shop,id);
    const prior=db.prepare('SELECT id,request_hash FROM customer_openings WHERE store_id=? AND request_id=?')
      .get(shop,input.requestId) as {id:string;request_hash:string}|undefined;
    if(prior) {
      if(prior.request_hash!==digest) throw new ConflictException('This old balance was already saved with different details');
      return {id:prior.id,created:false};
    }
    if(!customer.active) throw new ConflictException('This customer is archived');
    if(input.asOf>today()) throw new BadRequestException('The date cannot be in the future');
    if(liveOpening(store,id)) throw new ConflictException('An old balance is already entered for this customer');
    const opening=randomUUID(),at=new Date().toISOString();
    db.prepare('INSERT INTO customer_openings VALUES(?,?,?,?,?,?,?,?,?,?)')
      .run(opening,shop,id,input.requestId,digest,input.amountPaise,input.asOf,input.note,at,actor);
    postOpening(store,shop,'customer_opening',opening,id,input.amountPaise,at,actor);
    store.audit(actor,'customer.opening',JSON.stringify({id:opening,customerId:id}));
    return {id:opening,created:true};
  }).immediate();
  if(result.created) store.bump();
  return {id:result.id,balancePaise:getCustomer(store,shop,id).balancePaise};
}
/** Takes back a wrong old balance with a reversing entry. Refused once money was received against it. */
export function voidOpening(store:Store,shop:string,id:string,input:z.infer<typeof voidOpeningSchema>,actor:string):{balancePaise:number} {
  const db=store.db;
  const done=db.transaction(()=>{
    getCustomer(store,shop,id);
    const known=db.prepare('SELECT EXISTS(SELECT 1 FROM opening_voids v WHERE v.opening_id=o.id) FROM customer_openings o WHERE o.id=? AND o.customer_id=?')
      .pluck().get(input.openingId,id) as number|undefined;
    if(known===undefined) throw new NotFoundException('Old balance not found');
    if(known) return false;
    const opening=liveOpening(store,id)!;
    if(opening.paid) throw new ConflictException('A payment was already received against this old balance');
    const at=new Date().toISOString();
    db.prepare('INSERT INTO opening_voids VALUES(?,?,?,?)').run(opening.id,input.reason,at,actor);
    postOpening(store,shop,'customer_opening_void',opening.id,id,-opening.amount,at,actor);
    store.audit(actor,'customer.opening.void',JSON.stringify({id:opening.id,customerId:id}));
    return true;
  }).immediate();
  if(done) store.bump();
  return {balancePaise:getCustomer(store,shop,id).balancePaise};
}
function postOpening(store:Store,shop:string,type:string,source:string,customer:string,signed:number,at:string,actor:string) {
  const entry=randomUUID(),amount=Math.abs(signed);
  store.db.prepare('INSERT INTO journal_entries VALUES(?,?,?,?,?,?)').run(entry,shop,type,source,at,actor);
  const post=store.db.prepare('INSERT INTO journal_lines(entry_id,account,customer_id,debit_paise,credit_paise) VALUES(?,?,?,?,?)');
  post.run(entry,'customer_receivable',customer,signed>0?amount:0,signed>0?0:amount);
  post.run(entry,'opening_equity',null,signed>0?0:amount,signed>0?amount:0);
}

/** Checks the customer and the credit limit. Runs inside the sale transaction, so two counters cannot pass the limit together. */
export function saleCustomer(store:Store,shop:string,input:ConfirmSale) {
  if(!input.customerId) return undefined;
  const c=getCustomer(store,shop,input.customerId),credit=input.creditPaise??0;
  if(!c.active) throw new ConflictException('This customer is archived');
  if(credit&&c.balancePaise+credit>c.creditLimitPaise) throw new ConflictException('Credit limit exceeded');
  if(input.dueDate&&input.dueDate<today()) throw new BadRequestException('The due date has passed');
  return {id:c.id,name:c.name,phone:c.phone};
}
export function linkSale(store:Store,sale:string,entry:string,input:ConfirmSale) {
  if(!input.customerId) return;
  const credit=input.creditPaise??0;
  store.db.prepare('INSERT INTO sale_customers VALUES(?,?,?,?)').run(sale,input.customerId,credit,input.dueDate??null);
  if(credit) store.db.prepare("INSERT INTO journal_lines(entry_id,account,customer_id,debit_paise,credit_paise) VALUES(?,'customer_receivable',?,?,0)")
    .run(entry,input.customerId,credit);
}
