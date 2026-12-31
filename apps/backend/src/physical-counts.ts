import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { createHash,randomUUID } from 'node:crypto';
import type { PhysicalCount,CountSummary } from '@garment/contracts';
import type { Store } from './store';

type Lot={origin:number;batch:string|null;lot:string|null;qty:number};
export function lots(store:Store,shop:string,id:string) {
  return store.db.prepare(`SELECT m.id AS origin,m.batch_id AS batch,l.count_id AS lot,coalesce(b.available_quantity,l.available) AS qty
    FROM stock_movements m LEFT JOIN purchase_batches b ON b.id=m.batch_id
    LEFT JOIN count_lots l ON m.source_type='count' AND l.count_id=m.source_id
    WHERE m.store_id=? AND m.variant_id=? AND m.quantity>0 AND m.source_type IN ('purchase','count') AND m.bucket='available' ORDER BY m.id`)
    .all(shop,id) as Lot[];
}

export function readCount(store:Store,shop:string,id:string):CountSummary {
  const db=store.db;
  const row=db.prepare(`SELECT coalesce(b.available_quantity,0) AS available
    FROM variants v JOIN products p ON p.id=v.product_id
    LEFT JOIN inventory_balances b ON b.store_id=? AND b.variant_id=v.id
    WHERE v.id=? AND v.active=1 AND p.active=1`).get(shop,id) as {available:number}|undefined;
  if(!row) throw new NotFoundException('Active variant required');
  const movements=db.prepare(`SELECT coalesce(sum(quantity),0) AS total,coalesce(max(id),0) AS last
    FROM stock_movements WHERE store_id=? AND variant_id=? AND bucket='available'`).get(shop,id) as {total:number;last:number};
  const pending=!!db.prepare(`SELECT 1 FROM purchase_items i JOIN purchase_history p ON p.id=i.purchase_id
    WHERE p.store_id=? AND i.variant_id=? AND p.awaiting_invoice=1`).get(shop,id);
  const batches=db.prepare(`SELECT (SELECT coalesce(sum(b.available_quantity),0) FROM purchase_batches b
      JOIN purchase_items i ON i.id=b.purchase_item_id JOIN purchases p ON p.id=i.purchase_id WHERE p.store_id=? AND b.variant_id=?)
    +(SELECT coalesce(sum(l.available),0) FROM count_lots l JOIN physical_counts c ON c.id=l.count_id
      WHERE c.store_id=? AND c.variant_id=?)`).pluck().get(shop,id,shop,id) as number;
  const history=db.prepare(`SELECT id,at,expected,counted,reason FROM physical_counts
    WHERE store_id=? AND variant_id=? ORDER BY rowid DESC LIMIT 10`).all(shop,id) as (CountSummary['history'][number]&{id:string})[];
  const onsite=db.prepare('SELECT coalesce(sum(quantity),0) FROM stock_movements WHERE store_id=? AND variant_id=?').pluck().get(shop,id) as number;
  return {onsite,available:row.available,movements:movements.total,batches,pending,history,
    revision:[movements.last,history[0]?.id??'',Number(pending)].join('-')};
}

// Remaining landed value includes final supplier prices, tax, freight and prior count entries.
// Bonus units are included in available quantity. Round the entire variance once, half up.
export function valuation(store:Store,shop:string,id:string,onsite:number,delta:number,unitCostPaise?:number) {
  if(!delta) return 0;
  const value=store.db.prepare(`SELECT (SELECT coalesce(sum(i.total_paise-i.discount+i.freight+i.cgst+i.sgst+i.igst),0)
    FROM valued_purchase_items i JOIN purchases p ON p.id=i.purchase_id WHERE p.store_id=? AND i.variant_id=?)
    +(SELECT coalesce(sum(value_delta),0) FROM physical_counts WHERE store_id=? AND variant_id=?)
    -(SELECT coalesce(sum(l.cost),0) FROM sale_lines l JOIN sales s ON s.id=l.sale_id
      WHERE s.store_id=? AND l.variant_id=?)`)
    .pluck().get(shop,id,shop,id,shop,id) as number;
  if(!Number.isSafeInteger(value)||value<0||(!onsite&&value)) throw new ConflictException('Check inventory valuation');
  if(!onsite&&!unitCostPaise) throw new BadRequestException('Opening cost required');
  const qty=BigInt(onsite);
  const amount=qty ? (BigInt(value)*BigInt(Math.abs(delta))+qty/2n)/qty : BigInt(unitCostPaise!)*BigInt(delta);
  if(!Number.isSafeInteger(Number(amount))||!Number.isSafeInteger(value+Number(amount)*Math.sign(delta)))
    throw new BadRequestException('Value out of range');
  return Math.sign(delta)*Number(amount);
}

export function recordCount(store:Store,shop:string,id:string,input:PhysicalCount,actor:string,canPrice:boolean) {
  const db=store.db;
  const hash=createHash('sha256').update(JSON.stringify([actor,id,input])).digest('hex');
  const result=db.transaction(()=>{
    const prior=db.prepare('SELECT id,request_hash AS hash FROM physical_counts WHERE store_id=? AND request_id=?')
      .get(shop,input.requestId) as {id:string;hash:string}|undefined;
    if(prior) {
      if(prior.hash!==hash) throw new ConflictException('Count request already used');
      return {id:prior.id,created:false};
    }
    const snapshot=readCount(store,shop,id);
    if(snapshot.revision!==input.revision||snapshot.available!==input.expected)
      throw new ConflictException('Stock changed. Reopen and recount.');
    if(snapshot.available!==snapshot.movements||snapshot.available!==snapshot.batches)
      throw new ConflictException('Stock records do not reconcile');
    const delta=input.counted-input.expected;
    if(delta&&snapshot.pending) throw new ConflictException('Complete the supplier invoice first');
    if(input.unitCostPaise!==undefined && (snapshot.onsite!==0||!delta)) throw new BadRequestException('Unexpected cost');
    if(!snapshot.onsite&&delta&&!canPrice) throw new ForbiddenException('Cost permission required');
    const value=valuation(store,shop,id,snapshot.onsite,delta,input.unitCostPaise);
    const count=randomUUID(),at=new Date().toISOString();
    db.prepare(`INSERT INTO physical_counts SELECT ?,?,?,?, ?,sku,?,?,?,?,?,? FROM variants WHERE id=?`)
      .run(count,shop,id,input.requestId,hash,input.expected,input.counted,value,input.reason,actor,at,id);
    if(delta<0) {
      let remaining=-delta;
      for(const source of lots(store,shop,id)) {
        if(!remaining) break;
        const n=Math.min(source.qty,remaining);
        if(!n) continue;
        const changed=source.batch
          ?db.prepare('UPDATE purchase_batches SET available_quantity=available_quantity-? WHERE id=? AND available_quantity>=?').run(n,source.batch,n)
          :db.prepare('UPDATE count_lots SET available=available-? WHERE count_id=? AND available>=?').run(n,source.lot,n);
        if(changed.changes!==1) throw new ConflictException('Check batch quantities');
        db.prepare('INSERT INTO count_allocations VALUES(?,?,?,?)').run(count,source.batch,source.lot,n);
        remaining-=n;
      }
      if(remaining) throw new ConflictException('Insufficient batch stock');
    }
    if(delta>0) db.prepare('INSERT INTO count_lots VALUES(?,?)').run(count,delta);
    if(delta) {
      db.prepare(`INSERT INTO stock_movements(store_id,variant_id,source_type,source_id,bucket,quantity,at,actor)
        VALUES(?,?,'count',?,'available',?,?,?)`).run(shop,id,count,delta,at,actor);
      db.prepare(`INSERT INTO inventory_balances VALUES(?,?,?) ON CONFLICT(store_id,variant_id)
        DO UPDATE SET available_quantity=excluded.available_quantity`).run(shop,id,input.counted);
    }
    if(value) {
      const entry=randomUUID();
      db.prepare("INSERT INTO journal_entries VALUES(?,?,'count',?,?,?)").run(entry,shop,count,at,actor);
      const post=db.prepare('INSERT INTO journal_lines(entry_id,account,debit_paise,credit_paise) VALUES(?,?,?,?)');
      post.run(entry,'inventory',Math.max(0,value),Math.max(0,-value));
      post.run(entry,'stock_variance',Math.max(0,-value),Math.max(0,value));
    }
    store.audit(actor,'stock.count',count);
    return {id:count,created:true};
  })();
  if(result.created) store.bump();
  return {id:result.id};
}
