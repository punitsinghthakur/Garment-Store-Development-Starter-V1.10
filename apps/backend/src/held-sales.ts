import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { MAX_HELD_BILLS, MAX_RECEIPT_TOTAL, type ConfirmSale, type HeldBill, type HeldSummary, type HoldSale } from '@garment/contracts';
import { getCustomer } from './customers';
import type { Store } from './store';

/** A held bill is an unconfirmed cart. It never reserves stock, posts money or takes an invoice number. */
export const heldMigration=`
CREATE TABLE held_sales (
  id TEXT PRIMARY KEY,store_id TEXT NOT NULL REFERENCES stores(id),actor TEXT NOT NULL,
  writer TEXT NOT NULL,version INTEGER NOT NULL,label TEXT NOT NULL,lines TEXT NOT NULL,
  bill_discount INTEGER NOT NULL CHECK(bill_discount>=0),total INTEGER NOT NULL CHECK(total>0),
  pieces INTEGER NOT NULL CHECK(pieces>0),
  status TEXT NOT NULL CHECK(status IN ('open','sold','discarded')),sale_id TEXT REFERENCES sales(id),
  created_at TEXT NOT NULL,updated_at TEXT NOT NULL,
  CHECK((status='sold')=(sale_id IS NOT NULL))
) STRICT;
CREATE INDEX held_open ON held_sales(store_id,actor,updated_at) WHERE status='open';
`;

type Row={actor:string;writer:string;version:number;label:string;lines:string;bill_discount:number;status:string;customer_id:string|null};
const find=(store:Store,shop:string,actor:string|null,id:string)=>store.db
  .prepare('SELECT * FROM held_sales WHERE store_id=? AND id=? AND (? IS NULL OR actor=?)')
  .get(shop,id,actor,actor) as Row|undefined;
const changed=()=>new ConflictException('Held bill changed');

/** `actor` null means every cashier's bills, for administrators. */
export function listHeld(store:Store,shop:string,actor:string|null):HeldSummary[] {
  return store.db.prepare(`SELECT h.id,h.version,h.label,h.pieces,h.total AS totalPaise,h.updated_at AS at,
    coalesce(u.display_name,'') AS cashier,coalesce(c.name,'') AS customerName
    FROM held_sales h LEFT JOIN customers c ON c.id=h.customer_id LEFT JOIN users u ON 'user:'||u.id=h.actor
    WHERE h.store_id=? AND h.status='open' AND (? IS NULL OR h.actor=?) ORDER BY h.updated_at DESC,h.id LIMIT 500`)
    .all(shop,actor,actor) as HeldSummary[];
}

/** Lines come back with today's price and stock beside the rate the cashier typed. */
export function readHeld(store:Store,shop:string,actor:string|null,id:string):HeldBill {
  const row=find(store,shop,actor,id);
  if(!row||row.status!=='open') throw new NotFoundException('Held bill not found');
  const item=store.db.prepare(`SELECT v.id,p.name AS product,v.sku,coalesce(s.name,'') AS size,coalesce(c.name,'') AS color,
    v.price_paise AS pricePaise,v.mrp_paise AS mrpPaise,
    CASE WHEN v.active=1 AND p.active=1 THEN coalesce(b.available_quantity,0) ELSE 0 END AS stock
    FROM variants v JOIN products p ON p.id=v.product_id
    LEFT JOIN catalog_terms s ON s.id=v.size_id LEFT JOIN catalog_terms c ON c.id=v.color_id
    LEFT JOIN inventory_balances b ON b.variant_id=v.id AND b.store_id=? WHERE v.id=?`);
  return {id,version:row.version,label:row.label,billDiscountPaise:row.bill_discount,
    customer:row.customer_id?getCustomer(store,shop,row.customer_id):null,
    lines:(JSON.parse(row.lines) as HoldSale['lines']).map(l=>({...l,item:item.get(shop,l.variantId) as HeldBill['lines'][number]['item']}))};
}

/** Creates the bill, or saves it again after it was resumed. The same cart may always repeat its own save. */
export function holdSale(store:Store,shop:string,all:boolean,id:string,input:HoldSale,actor:string):{id:string;version:number} {
  const db=store.db;
  const net=input.lines.map(l=>l.quantity*l.ratePaise-l.discountPaise);
  const total=net.reduce((a,b)=>a+b,0)-input.billDiscountPaise;
  if(net.some(n=>n<=0)||total<=0||total>MAX_RECEIPT_TOTAL) throw new BadRequestException('Check quantity and discounts');
  const result=db.transaction(()=>{
    const known=db.prepare('SELECT 1 FROM variants WHERE id=?');
    if(input.lines.some(l=>!known.get(l.variantId))) throw new NotFoundException('Variant not found');
    // A cart whose sale went through must not come back as a held bill.
    if(db.prepare('SELECT 1 FROM sales WHERE store_id=? AND request_id=?').get(shop,input.requestId)) throw changed();
    const customer=input.customerId?getCustomer(store,shop,input.customerId).id:null;
    const row=find(store,shop,null,id);
    const lines=JSON.stringify(input.lines),at=new Date().toISOString();
    const pieces=input.lines.reduce((n,l)=>n+l.quantity,0);
    if(!row) {
      if(input.version||id!==input.requestId) throw changed();
      const open=db.prepare("SELECT count(*) FROM held_sales WHERE store_id=? AND actor=? AND status='open'").pluck().get(shop,actor) as number;
      if(open>=MAX_HELD_BILLS) throw new ConflictException('Too many held bills');
      db.prepare("INSERT INTO held_sales VALUES(?,?,?,?,1,?,?,?,?,?,'open',NULL,?,?,?)")
        .run(id,shop,actor,input.requestId,input.label,lines,input.billDiscountPaise,total,pieces,at,at,customer);
    } else {
      if(row.status!=='open'||(!all&&row.actor!==actor)) throw changed();
      const own=row.writer===input.requestId;
      if(own&&row.label===input.label&&row.lines===lines&&row.bill_discount===input.billDiscountPaise&&row.customer_id===customer)
        return {id,version:row.version,saved:false};
      if(!own&&row.version!==input.version) throw changed();
      db.prepare(`UPDATE held_sales SET writer=?,version=version+1,label=?,lines=?,bill_discount=?,total=?,pieces=?,updated_at=?,customer_id=? WHERE id=?`)
        .run(input.requestId,input.label,lines,input.billDiscountPaise,total,pieces,at,customer,id);
    }
    store.audit(actor,'sale.hold',JSON.stringify({id}));
    return {id,version:(row?.version??0)+1,saved:true};
  }).immediate();
  if(result.saved) store.bump();
  return {id:result.id,version:result.version};
}

export function discardHeld(store:Store,shop:string,all:boolean,id:string,version:number,actor:string) {
  const done=store.db.transaction(()=>{
    const row=find(store,shop,all?null:actor,id);
    if(!row) throw new NotFoundException('Held bill not found');
    if(row.version!==version||row.status==='sold') throw changed();
    if(row.status==='discarded') return false;
    store.db.prepare("UPDATE held_sales SET status='discarded',updated_at=? WHERE id=?").run(new Date().toISOString(),id);
    store.audit(actor,'sale.hold.discard',JSON.stringify({id}));
    return true;
  }).immediate();
  if(done) store.bump();
  return {ok:true};
}

/** Runs inside the sale transaction, so one held bill can become one sale only. */
export function closeHeld(store:Store,shop:string,all:boolean,input:ConfirmSale,sale:string,actor:string,at:string) {
  // Without `held`, look for a hold of this same cart whose answer never reached the cashier.
  const id=input.held?.id??input.requestId;
  const row=find(store,shop,null,id);
  if(!row&&!input.held) return;
  if(!row||row.status!=='open'||(!all&&row.actor!==actor)||
      (row.version!==input.held?.version&&row.writer!==input.requestId)) throw changed();
  store.db.prepare("UPDATE held_sales SET status='sold',sale_id=?,updated_at=? WHERE id=?").run(sale,at,id);
}
