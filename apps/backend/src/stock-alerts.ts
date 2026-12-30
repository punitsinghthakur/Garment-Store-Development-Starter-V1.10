import { ConflictException, ForbiddenException } from '@nestjs/common';
import { STOCK_PAGE_SIZE, type StockAlerts } from '@garment/contracts';
import type { Store } from './store';

function latestDueDay(now: Date, timeZone: string, time:string) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone, year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23',
  }).formatToParts(now);
  const value = (name:string) => Number(parts.find(p=>p.type===name)!.value);
  // Use calendar days even when a timezone changes its UTC offset.
  const [hour,minute]=time.split(':').map(Number);
  const due = Date.UTC(value('year'),value('month')-1,value('day')-(value('hour')*60+value('minute')<hour*60+minute?1:0));
  return new Date(due).toISOString().slice(0,10);
}

export function runStockReminders(store:Store, now=new Date()) {
  if(store.maintenance) return;
  const db=store.db;
  const shops=db.prepare('SELECT id,timezone,reminder_time AS time FROM stores').all() as {id:string;timezone:string;time:string}[];
  for(const {id,timezone,time} of shops) {
    const day=latestDueDay(now,timezone,time);
    if(db.prepare('SELECT 1 FROM stock_daily WHERE store_id=? AND local_day=?').get(id,day)) continue;
    const created=db.transaction(()=>{
      // Catch up only the most recent day. Never backdate an alert to a day before it opened.
      const active=db.prepare('SELECT id,opened_at FROM stock_alerts WHERE store_id=? AND closed_at IS NULL AND (snooze_until IS NULL OR snooze_until<=?)').all(id,now.toISOString()) as {id:number;opened_at:string}[];
      if(!active.length) return false;
      const date=new Intl.DateTimeFormat('sv-SE',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'});
      const eligible=active.filter(a=>date.format(new Date(a.opened_at))<=day && a.opened_at<=now.toISOString());
      if(!eligible.length) return false;
      db.prepare('INSERT INTO stock_daily VALUES(?,?,?)').run(id,day,now.toISOString());
      const add=db.prepare('INSERT INTO stock_reminders VALUES(?,?,?)');
      for(const alert of eligible) add.run(id,day,alert.id);
      return true;
    })();
    if(created) store.bump();
  }
}

export function readStockAlerts(store:Store,userId:string,page:number,closed:boolean,now=new Date()):StockAlerts {
  const db=store.db;
  const shop=db.prepare('SELECT s.id,s.timezone,s.reminder_time AS time,s.reminder_version AS scheduleVersion FROM stores s JOIN users u ON u.store_id=s.id WHERE u.id=? AND u.active=1')
    .get(userId) as {id:string;timezone:string;time:string;scheduleVersion:number}|undefined;
  if(!shop) throw new ForbiddenException();
  const {id,timezone,time,scheduleVersion}=shop;
  const day=latestDueDay(now,timezone,time);
  const counts=db.prepare(`SELECT count(*) FILTER(WHERE closed_at IS NULL) AS active,count(closed_at) AS closed
    FROM stock_alerts WHERE store_id=?`).get(id) as {active:number;closed:number};
  const reminders=db.prepare(`SELECT count(*) FROM stock_reminders r JOIN stock_alerts a ON r.alert_id=a.id
    WHERE r.store_id=? AND r.local_day=? AND a.closed_at IS NULL AND (a.snooze_until IS NULL OR a.snooze_until<=?)`).pluck().get(id,day,now.toISOString()) as number;
  if(!(closed?counts.closed:counts.active)) return {...counts,reminders,day,timezone,time,scheduleVersion,items:[]};
  const items=db.prepare(`SELECT a.id,a.snooze_version AS snoozeVersion,CASE WHEN a.closed_at IS NULL AND a.snooze_until>? THEN a.snooze_until END AS snoozeUntil,p.name AS productName,v.sku,coalesce(sz.name,'') AS size,coalesce(cl.name,'') AS color,
      a.opened_at AS openedAt,a.closed_at AS closedAt,coalesce(s.available,a.opening_quantity) AS quantity,
      coalesce(s.minimum,a.opening_minimum) AS minimum,
      CASE WHEN a.closed_at IS NOT NULL THEN 'closed' WHEN s.available=0 THEN 'out'
        WHEN s.available<=s.critical THEN 'critical' ELSE 'low' END AS level
    FROM stock_alerts a JOIN variants v ON v.id=a.variant_id JOIN products p ON p.id=v.product_id
    LEFT JOIN catalog_terms sz ON sz.id=v.size_id LEFT JOIN catalog_terms cl ON cl.id=v.color_id
    LEFT JOIN stock_shortages s ON a.closed_at IS NULL AND s.store_id=a.store_id AND s.variant_id=a.variant_id
    WHERE a.store_id=? AND a.closed_at IS ${closed?'NOT ':''}NULL
    ORDER BY a.id DESC LIMIT ? OFFSET ?`).all(now.toISOString(),id,STOCK_PAGE_SIZE,page*STOCK_PAGE_SIZE) as StockAlerts['items'];
  return { ...counts, reminders,day,timezone,time,scheduleVersion,items };
}

export function changeReminder(store:Store,storeId:string,actor:string,version:number,
  change:{time:string}|{alertId:number;paused:boolean},now=new Date()) {
  const db=store.db;
  const result=db.transaction(()=>{
    if('time' in change) {
      const current=db.prepare('SELECT reminder_time AS time,reminder_version AS version FROM stores WHERE id=?')
        .get(storeId) as {time:string;version:number};
      if(current.time===change.time) return current.version;
      if(current.version!==version) throw new ConflictException('Schedule changed');
      db.prepare('UPDATE stores SET reminder_time=?,reminder_version=reminder_version+1 WHERE id=?').run(change.time,storeId);
      store.audit(actor,'stock.reminder.time',change.time);
    } else {
      const current=db.prepare('SELECT snooze_until AS until,snooze_version AS version FROM stock_alerts WHERE store_id=? AND id=? AND closed_at IS NULL')
        .get(storeId,change.alertId) as {until:string|null;version:number}|undefined;
      if(!current) throw new ConflictException('Alert is no longer active');
      if(!!(current.until && current.until>now.toISOString())===change.paused) return current.version;
      if(current.version!==version) throw new ConflictException('Alert changed');
      const until=change.paused?new Date(now.getTime()+86_400_000).toISOString():null;
      db.prepare('UPDATE stock_alerts SET snooze_until=?,snooze_version=snooze_version+1 WHERE store_id=? AND id=?').run(until,storeId,change.alertId);
      store.audit(actor,change.paused?'stock.alert.snooze':'stock.alert.resume',String(change.alertId));
    }
    return version+1;
  })();
  store.bump();
  return {version:result};
}
