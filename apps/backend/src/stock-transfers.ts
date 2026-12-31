import { ConflictException } from '@nestjs/common';
import {createHash,randomUUID} from 'node:crypto';
import type {TransferInput} from '@garment/contracts';
import type {Store} from './store';
import {lots,readCount,valuation} from './physical-counts';

export function moveStock(store:Store,shop:string,id:string,input:TransferInput,actor:string) {
  const db=store.db;
  const hash=createHash('sha256').update(JSON.stringify([actor,id,input])).digest('hex');
  const result=db.transaction(()=>{
    const prior=db.prepare('SELECT id,request_hash AS hash FROM stock_transfers WHERE store_id=? AND request_id=?')
      .get(shop,input.requestId) as {id:string;hash:string}|undefined;
    if(prior) {
      if(prior.hash!==hash) throw new ConflictException('Transfer request already used');
      return {id:prior.id,created:false};
    }
    const before=readCount(store,shop,id);
    const state=db.prepare('SELECT last_id,reserved,quarantine,damaged FROM stock_states WHERE store_id=? AND variant_id=?')
      .get(shop,id) as {last_id:number;reserved:number;quarantine:number;damaged:number}|undefined;
    if(!state||state.last_id!==input.revision) throw new ConflictException('Stock changed. Reopen the transfer.');
    if(before.available!==before.movements||before.batches!==before.available)
      throw new ConflictException('Stock records do not reconcile');
    const {from,to,quantity}=input;
    if(quantity>(from==='available'?before.available:state[from])) throw new ConflictException('Insufficient stock');
    const transfer=randomUUID(),at=new Date().toISOString();
    // Ownership and total value do not change. Record a cost snapshot, never a second purchase.
    const cost=valuation(store,shop,id,before.onsite,-quantity);
    db.prepare('INSERT INTO stock_transfers VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(transfer,shop,id,input.requestId,hash,actor,at,input.reason,from,to,quantity,-cost,Number(before.pending));

    const sources=from==='available'?lots(store,shop,id):db.prepare(`
      SELECT a.origin_id AS origin,m.batch_id AS batch,CASE WHEN m.source_type='count' THEN m.source_id END AS lot,
        sum(CASE WHEN t.to_bucket=? THEN a.quantity ELSE -a.quantity END) AS qty
      FROM transfer_allocations a JOIN stock_transfers t ON t.id=a.transfer_id JOIN stock_movements m ON m.id=a.origin_id
      WHERE t.store_id=? AND t.variant_id=? AND (t.from_bucket=? OR t.to_bucket=?)
      GROUP BY a.origin_id HAVING qty>0 ORDER BY a.origin_id`).all(from,shop,id,from,from) as ReturnType<typeof lots>;
    let remaining=quantity;
    const direction=Number(to==='available')-Number(from==='available');
    for(const source of sources) {
      if(!remaining) break;
      const n=Math.min(remaining,source.qty);
      if(!n) continue;
      if(direction) {
        const change=source.batch
          ?db.prepare('UPDATE purchase_batches SET available_quantity=available_quantity+? WHERE id=?').run(direction*n,source.batch)
          :db.prepare('UPDATE count_lots SET available=available+? WHERE count_id=?').run(direction*n,source.lot);
        if(change.changes!==1) throw new ConflictException('Check batch quantities');
      }
      db.prepare('INSERT INTO transfer_allocations VALUES(?,?,?)').run(transfer,source.origin,n);
      remaining-=n;
    }
    if(remaining) throw new ConflictException('Unreconciled allocation');
    const add=db.prepare(`INSERT INTO stock_movements(store_id,variant_id,source_type,source_id,bucket,quantity,at,actor)
      VALUES(?,?,'transfer',?,?,?,?,?)`);
    add.run(shop,id,transfer,from,-quantity,at,actor);
    add.run(shop,id,transfer,to,quantity,at,actor);
    if(direction) db.prepare('UPDATE inventory_balances SET available_quantity=available_quantity+? WHERE store_id=? AND variant_id=?')
      .run(direction*quantity,shop,id);
    const after=readCount(store,shop,id);
    if(after.onsite!==before.onsite||after.available!==after.movements||after.batches!==after.available)
      throw new ConflictException('Stock records do not reconcile');
    store.audit(actor,'stock.transfer',JSON.stringify({transfer,inspected:input.inspected}));
    return {id:transfer,created:true};
  })();
  if(result.created) store.bump();
  return {id:result.id};
}
