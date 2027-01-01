import { BadRequestException, ConflictException } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { MAX_RECEIPT_TOTAL, SALE_REFUSALS, discountShares, type ConfirmSale, type SaleReceipt } from '@garment/contracts';
import { lots, readCount, valuation } from './physical-counts';
import { linkSale, saleCustomer } from './customers';
import { closeHeld } from './held-sales';
import type { Store } from './store';

type Shop={name:string;gst_registered:number;fy_start_month:number;invoice_prefix:string};
type Product={sku:string;name:string;size:string;color:string;hsn:string;mrpPaise:number;suggestedPaise:number;floor:number|null};
type Line=SaleReceipt['lines'][number];
/** What this seller may accept in a bill: below the lowest price, below cost. */
export type PriceRights={floor:boolean;cost:boolean};
const skus=(lines:{sku:string}[])=>[...new Set(lines.map(l=>l.sku))].join(', ');
const refuse=(reason:keyof typeof SALE_REFUSALS,sku:string)=>new ConflictException(SALE_REFUSALS[reason]+': '+sku);

function invoiceNumber(store:Store,shop:string,profile:Shop,now:Date) {
  const year=now.getFullYear()-Number(now.getMonth()+1<profile.fy_start_month);
  const key='sale:'+shop+':'+year;
  const n=store.db.prepare(`INSERT INTO sequences VALUES(?,1)
    ON CONFLICT(name) DO UPDATE SET value=value+1 RETURNING value`).pluck().get(key) as number;
  return [profile.invoice_prefix,year+'-'+String(year+1).slice(-2),String(n).padStart(6,'0')].filter(Boolean).join('/');
}

function price(store:Store,input:ConfirmSale,rights:PriceRights) {
  const lookup=store.db.prepare(`SELECT v.sku,p.name,p.hsn,coalesce(s.name,'') AS size,coalesce(c.name,'') AS color,
    v.mrp_paise AS mrpPaise,v.price_paise AS suggestedPaise,v.floor_paise AS floor
    FROM variants v JOIN products p ON p.id=v.product_id
    LEFT JOIN catalog_terms s ON s.id=v.size_id LEFT JOIN catalog_terms c ON c.id=v.color_id
    WHERE v.id=? AND v.active=1 AND p.active=1`);
  const amounts=input.lines.map(l=>l.quantity*l.ratePaise-l.discountPaise);
  const subtotal=amounts.reduce((a,b)=>a+b,0);
  const totalPaise=subtotal-input.billDiscountPaise;
  if(amounts.some(n=>n<=0)||subtotal>MAX_RECEIPT_TOTAL||totalPaise<=0||
      input.payments.reduce((n,p)=>n+p.amountPaise,input.creditPaise??0)!==totalPaise)
    throw new BadRequestException('Check discounts and payment total');
  const shares=discountShares(amounts,input.billDiscountPaise);
  const low:{sku:string;floorPaise:number;soldPaise:number}[]=[];
  const lines=input.lines.map((line,i)=>{
    const variant=lookup.get(line.variantId) as Product|undefined;
    if(!variant) throw new ConflictException('Active variant required');
    const {floor,...snapshot}=variant;
    const billDiscountPaise=shares[i];
    const net=amounts[i]-billDiscountPaise;
    if(line.ratePaise>variant.mrpPaise) throw refuse('mrp',variant.sku);
    if(net<=0) throw refuse('price',variant.sku);
    if(net<(floor??0)*line.quantity) low.push({sku:variant.sku,floorPaise:floor!*line.quantity,soldPaise:net});
    return {...line,...snapshot,billDiscountPaise,totalPaise:net};
  });
  if(low.length&&!(input.lowPrice&&rights.floor)) throw refuse('price',skus(low));
  return {lines,totalPaise,low};
}

function consume(store:Store,shop:string,sale:string,position:number,line:Line,at:string,actor:string) {
  const db=store.db,id=line.variantId;
  const before=readCount(store,shop,id);
  if(before.available<line.quantity) throw refuse('stock',line.sku);
  if(before.available!==before.batches||before.available!==before.movements)
    throw new ConflictException('Check available stock');
  if(before.pending) throw refuse('pending',line.sku);
  const cost=-valuation(store,shop,id,before.onsite,-line.quantity);
  const lineId=randomUUID();
  db.prepare('INSERT INTO sale_lines VALUES(?,?,?,?,?,?,?)').run(lineId,sale,position,id,line.quantity,line.totalPaise,cost);
  let remaining=line.quantity;
  for(const source of lots(store,shop,id)) {
    if(!remaining) break;
    const n=Math.min(remaining,source.qty);
    if(!n) continue;
    const changed=source.batch
      ?db.prepare('UPDATE purchase_batches SET available_quantity=available_quantity-? WHERE id=? AND available_quantity>=?').run(n,source.batch,n)
      :db.prepare('UPDATE count_lots SET available=available-? WHERE count_id=? AND available>=?').run(n,source.lot,n);
    if(changed.changes!==1) throw new ConflictException('Stock changed');
    db.prepare('INSERT INTO sale_allocations VALUES(?,?,?)').run(lineId,source.origin,n);
    remaining-=n;
  }
  if(remaining||db.prepare(`UPDATE inventory_balances SET available_quantity=available_quantity-?
    WHERE store_id=? AND variant_id=? AND available_quantity>=?`).run(line.quantity,shop,id,line.quantity).changes!==1)
    throw new ConflictException('Stock changed');
  db.prepare(`INSERT INTO stock_movements(store_id,variant_id,source_type,source_id,bucket,quantity,at,actor)
    VALUES(?,?,'sale',?,'available',?,?,?)`).run(shop,id,lineId,-line.quantity,at,actor);
  return cost;
}

export function confirmSale(store:Store,shop:string,input:ConfirmSale,actor:string,channel:string,all=false,
  rights:PriceRights={floor:false,cost:false}):SaleReceipt {
  const db=store.db;
  const hash=createHash('sha256').update(JSON.stringify([actor,channel,input])).digest('hex');
  const result=db.transaction(()=>{
    const prior=db.prepare('SELECT request_hash,receipt FROM sales WHERE store_id=? AND request_id=?')
      .get(shop,input.requestId) as {request_hash:string;receipt:string}|undefined;
    if(prior) {
      if(prior.request_hash!==hash) throw new ConflictException('Request already used');
      return {receipt:JSON.parse(prior.receipt) as SaleReceipt,created:false};
    }
    const profile=db.prepare('SELECT name,gst_registered,fy_start_month,invoice_prefix FROM stores WHERE id=?').get(shop) as Shop;
    if(profile.gst_registered) throw new ConflictException('GST billing is not available yet');
    const {lines,totalPaise,low}=price(store,input,rights);
    const customer=saleCustomer(store,shop,input);
    const now=new Date(),at=now.toISOString(),id=randomUUID();
    const receipt:SaleReceipt={id,at,storeName:profile.name,invoiceNumber:invoiceNumber(store,shop,profile,now),
      taxMode:'non-gst',lines,billDiscountPaise:input.billDiscountPaise,totalPaise,payments:input.payments,
      ...(customer&&{customer}),...(input.creditPaise&&{creditPaise:input.creditPaise}),...(input.dueDate&&{dueDate:input.dueDate})};
    db.prepare('INSERT INTO sales VALUES(?,?,?,?,?,?,?,?,?,?)')
      .run(id,shop,input.requestId,hash,actor,channel,at,receipt.invoiceNumber,totalPaise,JSON.stringify(receipt));
    closeHeld(store,shop,all,input,id,actor,at);
    const costs=lines.map((line,i)=>consume(store,shop,id,i,line,at,actor)),cost=costs.reduce((a,b)=>a+b,0);
    const loss=lines.filter((line,i)=>line.totalPaise<costs[i]);
    if(loss.length&&!(input.lowPrice==='cost'&&rights.cost)) throw refuse(rights.cost?'cost':'price',skus(loss));
    if(low.length||loss.length) store.audit(actor,'sale.price.exception',JSON.stringify({id,belowFloor:low,belowCost:loss.map(l=>l.sku)}));
    const entry=randomUUID();
    db.prepare("INSERT INTO journal_entries VALUES(?,?,'sale',?,?,?)").run(entry,shop,id,at,actor);
    const post=db.prepare('INSERT INTO journal_lines(entry_id,account,debit_paise,credit_paise) VALUES(?,?,?,?)');
    for(const {mode,amountPaise} of input.payments) {
      db.prepare('INSERT INTO sale_payments VALUES(?,?,?)').run(id,mode,amountPaise);
      post.run(entry,mode==='cash'?'cash':'bank',amountPaise,0);
    }
    linkSale(store,id,entry,input);
    post.run(entry,'sales',0,totalPaise);
    if(cost) {
      post.run(entry,'cogs',cost,0);
      post.run(entry,'inventory',0,cost);
    }
    db.prepare('INSERT INTO sale_outbox VALUES(?,?,NULL)').run(id,at);
    store.audit(actor,'sale.confirm',JSON.stringify({id,invoiceNumber:receipt.invoiceNumber}));
    return {receipt,created:true};
  }).immediate();
  if(result.created) store.bump();
  return result.receipt;
}
