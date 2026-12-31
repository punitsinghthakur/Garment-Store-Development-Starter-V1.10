import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { decode } from 'jpeg-js';
import { INVOICE_PHOTO_PREFIX, type InvoicePhoto, STOCK_PAGE_SIZE, invoiceLineTotal, type PayInvoice, type DealerLedger, type NewOrder, type OrderAction, type OrderPage, type PurchaseOrder, type ConfirmPurchase, type PurchaseLine, type PurchasePage, type PurchaseReceipt, type PurchaseSummary, type StockRule, type ReorderSuggestion, type bulkRulesSchema, type StockItem, type StockPage, type stockQuerySchema } from '@garment/contracts';
import type { z } from 'zod';
import type { Store } from './store';

type Query = z.infer<typeof stockQuerySchema>;
type VariantRow = Pick<StockItem,'variantId'|'productName'|'sku'|'size'|'color'|'available'> & { receivable: number };
const variantFields = `v.id AS variantId, p.name AS productName, v.sku, coalesce(sz.name,'') AS size,
  coalesce(cl.name,'') AS color, coalesce(b.available_quantity,0) AS available,
  (v.active=1 AND p.active=1) AS receivable FROM variants v JOIN products p ON p.id=v.product_id
  LEFT JOIN catalog_terms sz ON sz.id=v.size_id LEFT JOIN catalog_terms cl ON cl.id=v.color_id
  LEFT JOIN inventory_balances b ON b.variant_id=v.id AND b.store_id=?`;
const variantSelect = `SELECT ${variantFields}`;
const purchaseSelect = `SELECT id, awaiting_invoice AS awaitingInvoice,delivery_ref AS deliveryRef,delivery_date AS deliveryDate,estimate_paise AS estimatePaise, supplier_id AS supplierId, supplier_name AS supplierName, invoice_number AS invoiceNumber,
  invoice_date AS invoiceDate, received_at AS receivedAt, total_paise AS totalPaise, quantity,
  (SELECT coalesce(sum(j.debit_paise),0) FROM supplier_payments m
    JOIN journal_entries e ON e.source_type='supplier_payment' AND e.source_id=m.id AND e.store_id=m.store_id
    JOIN journal_lines j ON j.entry_id=e.id AND j.account='supplier_payable' WHERE m.purchase_id=purchases.id) AS paidPaise,
  (SELECT coalesce(sum(r.quantity),0) FROM purchase_rejections r JOIN purchase_items i ON i.id=r.item_id
    WHERE i.purchase_id=purchases.id) +
  (SELECT coalesce(sum(v.quantity),0) FROM rejected_variants v WHERE v.purchase_id=purchases.id OR v.rejected_id=purchases.id)
    AS rejectedQuantity,
  (SELECT number FROM purchase_orders WHERE id=purchases.order_id) AS orderNumber FROM purchase_history AS purchases`;
const indiaDate = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

const checksum = (bytes:Buffer) => createHash('sha256').update(bytes).digest('hex');
function validatedPhoto(data:string) {
  const bytes=Buffer.from(data.slice(INVOICE_PHOTO_PREFIX.length),'base64');
  try {
    if (INVOICE_PHOTO_PREFIX+bytes.toString('base64')!==data || bytes.readUInt16BE(bytes.length-2)!==0xffd9)
      throw new Error();
    const {width,height}=decode(bytes,{tolerantDecoding:false,maxResolutionInMP:4,maxMemoryUsageInMB:96});
    if (!width || !height || Math.max(width,height)>2000) throw new Error();
    return bytes;
  } catch {
    throw new BadRequestException('Invalid invoice photo');
  }
}

export class PurchaseService {
  constructor(private readonly store: Store) {}
  private get db() { return this.store.db; }
  storeId(userId: string): string {
    const id = this.db.prepare('SELECT store_id FROM users WHERE id=? AND active=1').pluck().get(userId);
    if (typeof id !== 'string') throw new ForbiddenException();
    return id;
  }
  setRule(id:string, input:StockRule, userId:string, actor:string) {
    const storeId=this.storeId(userId);
    const result=this.db.transaction(()=>this.writeRule(storeId,id,input,actor))();
    if (result.changed) this.store.bump();
    return {version:result.version};
  }
  setCategory(id:string,input:StockRule,userId:string,actor:string) {
    const storeId=this.storeId(userId);
    const version=this.db.transaction(()=>{
      if(!this.db.prepare("SELECT 1 FROM catalog_terms WHERE id=? AND kind='category' AND parent_id IS NULL").get(id))
        throw new NotFoundException('Category not found');
      const previous=this.db.prepare('SELECT version,minimum,critical,target FROM category_rules WHERE store_id=? AND category_id=?')
        .get(storeId,id) as {version:number;minimum:number|null;critical:number|null;target:number|null}|undefined;
      const {minimum=null,critical=null,target=null}=input.limits??{};
      if(previous && previous.minimum===minimum && previous.critical===critical && previous.target===target) return previous.version;
      if((previous?.version??0)!==input.version) throw new ConflictException('Category limits changed');
      this.db.prepare(`INSERT INTO category_rules VALUES(?,?,?,?,?,?) ON CONFLICT(store_id,category_id)
        DO UPDATE SET version=excluded.version,minimum=excluded.minimum,critical=excluded.critical,target=excluded.target`)
        .run(storeId,id,input.version+1,minimum,critical,target);
      // Fire the product shortage trigger for each affected product in this transaction.
      this.db.prepare('UPDATE products SET low_stock=low_stock WHERE category_id=?').run(id);
      this.store.audit(actor,'stock.category',JSON.stringify({id,...input}));
      return input.version+1;
    })();
    this.store.bump();
    return {version};
  }
  setRules(input:z.infer<typeof bulkRulesSchema>,userId:string,actor:string) {
    const storeId=this.storeId(userId);
    const saved=this.db.transaction(()=>input.variants.map(({id,version})=>
      this.writeRule(storeId,id,{version,limits:input.limits},actor)))();
    if(saved.some(s=>s.changed)) this.store.bump();
    return {count:saved.length};
  }
  private writeRule(storeId:string,id:string,input:StockRule,actor:string) {
      const variant=this.db.prepare(variantSelect+' WHERE v.id=?').get(storeId,id) as VariantRow|undefined;
      if (!variant?.receivable) throw new NotFoundException('Active variant required');
      const previous=this.db.prepare('SELECT version,minimum,critical,target FROM stock_rules WHERE store_id=? AND variant_id=? ORDER BY version DESC LIMIT 1')
        .get(storeId,id) as {version:number;minimum:number|null;critical:number|null;target:number|null}|undefined;
      const {minimum=null,critical=null,target=null}=input.limits??{};
      const version=previous?.version??0;
      if (previous && previous.minimum===minimum && previous.critical===critical && previous.target===target)
        return {version,changed:false};
      if (version!==input.version) throw new ConflictException('Stock limits changed. Reopen the form.');
      this.db.prepare('INSERT INTO stock_rules VALUES(?,?,?,?,?,?,?,?)')
        .run(storeId,id,version+1,minimum,critical,target,actor,new Date().toISOString());
      this.store.audit(actor,'stock.rule',id);
      return {version:version+1,changed:true};
  }
  reorder(id:string,userId:string):ReorderSuggestion {
    const storeId=this.storeId(userId);
    const rule=this.db.prepare(`SELECT r.target,coalesce(b.available_quantity,0) AS available FROM stock_limits r
      JOIN variants v ON v.id=r.variant_id JOIN products p ON p.id=v.product_id
      LEFT JOIN inventory_balances b ON b.store_id=r.store_id AND b.variant_id=r.variant_id
      WHERE r.store_id=? AND r.variant_id=? AND v.active=1 AND p.active=1`)
      .get(storeId,id) as {target:number|null;available:number}|undefined;
    if(!rule?.target) throw new ConflictException('Set an active variant target first');
    // A sent order is already with the supplier. Unsent drafts are not expected receipts.
    const incoming=this.db.prepare(`SELECT coalesce(sum(max(0,i.quantity-
      (SELECT coalesce(sum(x.quantity),0) FROM purchases p JOIN purchase_items x ON x.purchase_id=p.id
       WHERE p.order_id=o.id AND x.variant_id=i.variant_id))),0)
      FROM order_items i JOIN purchase_orders o ON i.order_id=o.id
      WHERE o.store_id=? AND i.variant_id=? AND o.state IN ('sent','confirmed')`).pluck().get(storeId,id) as number;
    return {target:rule.target,available:rule.available,incoming,suggested:Math.max(0,rule.target-rule.available-incoming)};
  }
  stock(q: Query & {attention?:'1';idleDays?:number}, userId: string): StockPage {
    const storeId = this.storeId(userId);
    const where = ` WHERE ((v.active=1 AND p.active=1) OR st.onsite>0)
      AND (?='' OR instr(lower(p.name),lower(?))>0 OR instr(lower(v.sku),lower(?))>0
      OR instr(lower(coalesce(sz.name,'')),lower(?))>0 OR instr(lower(coalesce(cl.name,'')),lower(?))>0
      OR EXISTS (SELECT 1 FROM barcodes bc WHERE bc.variant_id=v.id AND instr(bc.code,?)>0))`;
    const limits = ' JOIN stock_limits r ON r.store_id=? AND r.variant_id=v.id LEFT JOIN stock_states st ON st.store_id=r.store_id AND st.variant_id=v.id';
    const filter = (q.idleDays?' AND b.available_quantity>0 AND st.lastMovement<=?':'')+(q.attention ? ' AND (coalesce(b.available_quantity,0)=0 OR b.available_quantity<r.minimum)' : '');
    const fields = `coalesce(st.reserved,0) AS reserved,coalesce(st.quarantine,0) AS quarantine,
      coalesce(st.damaged,0) AS damaged,coalesce(st.onsite,0) AS onsite,coalesce(st.last_id,0) AS movementRevision,st.lastMovement,
      r.ruleVersion,r.minimum,r.critical,r.target,r.categoryId,r.categoryName,r.categoryVersion,
      r.categoryMinimum,r.categoryCritical,r.categoryTarget,r.ruleSource,`;
    const base = `SELECT ${fields}${variantFields}` + limits + where + filter;
    const params = [storeId,storeId, ...Array(6).fill(q.q)];
    if(q.idleDays) params.push(new Date(Date.now()-q.idleDays*86400000).toISOString());
    const total = this.db.prepare('SELECT count(*) FROM (' + base + ')').pluck().get(...params) as number;
    const rows = this.db.prepare(base + ' ORDER BY p.name COLLATE NOCASE,p.id,cl.name,sz.sort,sz.name,v.sku LIMIT ? OFFSET ?')
      .all(...params, STOCK_PAGE_SIZE, q.page * STOCK_PAGE_SIZE) as (VariantRow & Omit<StockItem,'level'|'receivable'>)[];
    return { total, items: rows.map(r => ({ ...r, receivable: !!r.receivable, level: !r.available ? "out" : r.minimum===null ? "unset" : r.available<=(r.critical??0) ? "critical" : r.available<r.minimum ? "low" : "normal" })) };
  }
  list(q: Query, userId: string): PurchasePage {
    const where = " WHERE store_id=? AND (?='' OR instr(lower(invoice_number),lower(?))>0 OR instr(lower(supplier_name),lower(?))>0 OR instr(lower(delivery_ref),lower(?))>0)";
    const params = [this.storeId(userId), q.q, q.q, q.q, q.q];
    return {
      total: this.db.prepare('SELECT count(*) FROM purchase_history' + where).pluck().get(...params) as number,
      items: this.db.prepare(purchaseSelect + where + ' ORDER BY received_at DESC,id LIMIT ? OFFSET ?')
        .all(...params, STOCK_PAGE_SIZE, q.page * STOCK_PAGE_SIZE) as PurchaseSummary[],
    };
  }
  get(id: string, userId: string): PurchaseReceipt {
    const purchase = this.db.prepare(purchaseSelect + ' WHERE id=? AND store_id=?').get(id, this.storeId(userId)) as PurchaseSummary | undefined;
    if (!purchase) throw new NotFoundException('Purchase not found');
    const lines = this.db.prepare(`SELECT i.id, i.variant_id AS variantId,i.product_name AS productName,i.sku,i.size,i.color,i.quantity,
      i.unit_cost_paise AS unitCostPaise,i.bonus,i.discount,i.freight,i.cgst,i.sgst,i.igst,i.hsn,
      i.total_paise-i.discount+i.freight+i.cgst+i.sgst+i.igst AS totalPaise,b.id AS batchId
      FROM valued_purchase_items i JOIN purchase_batches b ON b.purchase_item_id=i.id WHERE i.purchase_id=? ORDER BY i.sequence`).all(id) as PurchaseLine[];
    const rejected=this.db.prepare(`SELECT r.item_id AS itemId,r.quantity,r.reason FROM purchase_rejections r
      JOIN purchase_items i ON i.id=r.item_id WHERE i.purchase_id=?`).all(id) as {itemId:string;quantity:number;reason:string}[];
    const byId=new Map(rejected.map(r=>[r.itemId,{quantity:r.quantity,reason:r.reason}]));
    const refused=this.db.prepare(`SELECT id,variant_id AS variantId,product_name AS productName,sku,size,color,hsn,quantity,reason
      FROM rejected_variants WHERE purchase_id=? OR rejected_id=? ORDER BY rowid`).all(id,id) as
      (Pick<PurchaseLine,'id'|'variantId'|'productName'|'sku'|'size'|'color'|'hsn'> & {quantity:number;reason:string})[];
    const hasInvoicePhoto=!!this.db.prepare(`SELECT 1 FROM purchase_photos WHERE purchase_id=?
      UNION ALL SELECT 1 FROM rejected_deliveries WHERE id=? AND photo IS NOT NULL`).get(id,id);
    return { ...purchase,hasInvoicePhoto,lines:[
      ...lines.map(l=>({...l,rejection:byId.get(l.id)})),
      ...refused.map(({quantity,reason,...item})=>({...item,quantity:0,unitCostPaise:0,totalPaise:0,batchId:null,rejection:{quantity,reason}})),
    ] };
  }
  photo(id:string,userId:string,actor:string):InvoicePhoto {
    const row=this.db.prepare(`SELECT f.content,f.sha256 FROM purchase_photos f
      JOIN purchases p ON p.id=f.purchase_id WHERE p.id=? AND p.store_id=?
      UNION ALL SELECT photo,sha256 FROM rejected_deliveries WHERE id=? AND store_id=? AND photo IS NOT NULL`)
      .get(id,this.storeId(userId),id,this.storeId(userId)) as
      {content:Buffer;sha256:string}|undefined;
    if (!row) throw new NotFoundException('Invoice photo not found');
    if (checksum(row.content)!==row.sha256) throw new ConflictException('Invalid invoice photo');
    this.store.audit(actor,'purchase.photo.view',id);
    return {photo:INVOICE_PHOTO_PREFIX+row.content.toString('base64')};
  }
  private order(id: string, storeId: string): PurchaseOrder {
    const header = this.db.prepare(`SELECT id,number,supplier_id AS supplierId,supplier_name AS supplierName,
      due_date AS dueDate,state FROM purchase_orders WHERE id=? AND store_id=?`).get(id,storeId) as Omit<PurchaseOrder,'lines'> | undefined;
    if (!header) throw new NotFoundException('Order not found');
    // Immutable receipt lines are the sole source of received quantities.
    const lines = this.db.prepare(`SELECT o.variant_id AS variantId,o.product_name AS productName,o.sku,o.size,o.color,
      o.quantity,o.unit_cost_paise AS unitCostPaise,coalesce(r.received,0) AS received
      FROM order_items o LEFT JOIN (
        SELECT i.variant_id,sum(i.quantity) AS received FROM purchases p
        JOIN purchase_items i ON i.purchase_id=p.id WHERE p.order_id=? GROUP BY i.variant_id
      ) r ON r.variant_id=o.variant_id WHERE o.order_id=? ORDER BY o.rowid`).all(id,id) as PurchaseOrder['lines'];
    if (lines.some(l => l.received > 0))
      header.state = lines.every(l => l.received === l.quantity) ? 'full' : 'partial';
    return { ...header, lines };
  }
  orders(q: Query, userId: string): OrderPage {
    const storeId = this.storeId(userId);
    const where = ' FROM purchase_orders WHERE store_id=? AND (instr(lower(supplier_name),lower(?))>0 OR CAST(number AS TEXT)=?)';
    const params = [storeId,q.q,q.q];
    const ids = this.db.prepare('SELECT id'+where+' ORDER BY number DESC LIMIT ? OFFSET ?')
      .pluck().all(...params,STOCK_PAGE_SIZE,q.page*STOCK_PAGE_SIZE) as string[];
    return {
      total: this.db.prepare('SELECT count(*)'+where).pluck().get(...params) as number,
      items: ids.map(id => this.order(id,storeId)),
    };
  }
  createOrder(input: NewOrder, userId: string, actor: string) {
    const storeId = this.storeId(userId);
    const digest = createHash('sha256').update(JSON.stringify(input)).digest('hex');
    const id = randomUUID();
    const saved = this.db.transaction(() => {
      const prior = this.db.prepare('SELECT id,request_hash FROM purchase_orders WHERE store_id=? AND request_id=?')
        .get(storeId,input.requestId) as { id: string; request_hash: string } | undefined;
      if (prior) {
        if (prior.request_hash !== digest) throw new ConflictException('Order already saved with different details');
        return prior.id;
      }
      const name = this.db.prepare('SELECT name FROM suppliers WHERE id=? AND store_id=? AND active=1').pluck().get(input.supplierId,storeId);
      if (typeof name !== 'string') throw new BadRequestException('Choose an active dealer');
      this.db.prepare(`INSERT INTO purchase_orders(id,store_id,supplier_id,supplier_name,due_date,request_id,request_hash)
        VALUES(?,?,?,?,?,?,?)`).run(id,storeId,input.supplierId,name,input.dueDate,input.requestId,digest);
      const insert = this.db.prepare('INSERT INTO order_items VALUES(?,?,?,?,?,?,?,?)');
      for (const line of input.lines) {
        const v = this.db.prepare(variantSelect+' WHERE v.id=?').get(storeId,line.variantId) as VariantRow | undefined;
        if (!v?.receivable) throw new BadRequestException('Choose an active product variant');
        insert.run(id,v.variantId,v.productName,v.sku,v.size,v.color,line.quantity,line.unitCostPaise);
      }
      this.store.audit(actor,'order.draft',id);
      return id;
    })();
    if (saved === id) this.store.bump();
    return this.order(saved,storeId);
  }
  changeOrder(id: string, state: OrderAction, userId: string, actor: string) {
    const storeId = this.storeId(userId);
    const changed = this.db.transaction(() => {
      const current = this.order(id,storeId).state;
      if (current === state) return false;
      const valid = (current === 'draft' && state === 'sent') ||
        (current === 'sent' && state === 'confirmed') ||
        (['draft','sent','confirmed'].includes(current) && state === 'cancelled');
      if (!valid) throw new ConflictException('Order status changed. Refresh the order');
      this.db.prepare('UPDATE purchase_orders SET state=? WHERE id=? AND store_id=?').run(state,id,storeId);
      this.store.audit(actor,'order.'+state,id);
      return true;
    })();
    if (changed) this.store.bump();
    return this.order(id,storeId);
  }
  ledger(supplierId: string, page: number, userId: string): DealerLedger {
    const storeId = this.storeId(userId);
    const from = ` FROM journal_lines j JOIN journal_entries e ON e.id=j.entry_id
      LEFT JOIN supplier_payments m ON e.source_type='supplier_payment' AND m.id=e.source_id
      LEFT JOIN purchase_history p ON p.id=coalesce(m.purchase_id,e.source_id) AND p.store_id=e.store_id
      WHERE j.account='supplier_payable' AND j.supplier_id=? AND e.store_id=?`;
    const summary = this.db.prepare('SELECT count(*) AS total,coalesce(sum(credit_paise-debit_paise),0) AS balancePaise'+from)
      .get(supplierId,storeId) as Pick<DealerLedger,'total'|'balancePaise'>;
    if (!Number.isSafeInteger(summary.balancePaise)) throw new ConflictException('Balance exceeds supported limit');
    const items = this.db.prepare(`SELECT j.id,e.at,p.invoice_number AS invoiceNumber,m.mode,m.reference,
      j.debit_paise AS debit,j.credit_paise AS credit,
      sum(j.credit_paise-j.debit_paise) OVER (ORDER BY j.id) AS balance`+from+' ORDER BY j.id DESC LIMIT ? OFFSET ?')
      .all(supplierId,storeId,STOCK_PAGE_SIZE,page*STOCK_PAGE_SIZE) as DealerLedger['items'];
    return {...summary,items};
  }
  pay(id:string, input:PayInvoice, userId:string, actor:string) {
    const storeId=this.storeId(userId);
    const created=this.db.transaction(()=>this.postPayment(id,input,storeId,actor))();
    if (created) this.store.bump();
    return this.get(id,userId);
  }
  // Called inside either the receipt transaction or a standalone payment transaction.
  private postPayment(id:string, input:PayInvoice, storeId:string, actor:string) {
    const digest=createHash('sha256').update(JSON.stringify([id,input.payment])).digest('hex');
    const prior=this.db.prepare('SELECT request_hash FROM supplier_payments WHERE store_id=? AND request_id=?')
      .pluck().get(storeId,input.requestId);
    if (prior) {
      if (prior!==digest) throw new ConflictException('Payment request already used');
      return false;
    }
    const invoice=this.db.prepare(purchaseSelect+' WHERE id=? AND store_id=?').get(id,storeId) as PurchaseSummary|undefined;
    if (!invoice) throw new NotFoundException('Purchase not found');
    const {amountPaise,mode,reference}=input.payment;
    if (invoice.awaitingInvoice) throw new ConflictException('Record the supplier invoice before payment');
    if (amountPaise>invoice.totalPaise-invoice.paidPaise) throw new ConflictException('Payment exceeds invoice balance');
    const payment=randomUUID(),entry=randomUUID();
    this.db.prepare('INSERT INTO supplier_payments VALUES(?,?,?,?,?,?,?)')
      .run(payment,storeId,id,input.requestId,digest,mode,reference);
    this.db.prepare("INSERT INTO journal_entries VALUES(?,?,'supplier_payment',?,?,?)")
      .run(entry,storeId,payment,new Date().toISOString(),actor);
    const post=this.db.prepare('INSERT INTO journal_lines(entry_id,account,supplier_id,debit_paise,credit_paise) VALUES(?,?,?,?,?)');
    post.run(entry,'supplier_payable',invoice.supplierId,amountPaise,0);
    post.run(entry,mode==='cash'?'cash':'bank',null,0,amountPaise);
    this.store.audit(actor,'supplier.payment',payment);
    return true;
  }
  private checkedReference(storeId:string,input:ConfirmPurchase,receiptId='') {
    const key=input.invoiceNumber.normalize('NFKC').toLowerCase().replace(/\s+/g,' ').trim();
    const args=[storeId,input.supplierId,key];
    if (this.db.prepare('SELECT 1 FROM delivery_history WHERE store_id=? AND supplier_id=? AND invoice_key=? AND id<>?').get(...args,receiptId)
        || this.db.prepare('SELECT 1 FROM linked_invoices WHERE store_id=? AND supplier_id=? AND invoice_key=?').get(...args))
      throw new ConflictException('This supplier invoice was already received');
    return key;
  }

  linkInvoice(id:string,input:ConfirmPurchase,userId:string,actor:string) {
    const storeId=this.storeId(userId);
    const digest=createHash('sha256').update(JSON.stringify([id,input])).digest('hex');
    const created=this.db.transaction(()=>{
      const prior=this.db.prepare('SELECT request_hash FROM linked_invoices WHERE store_id=? AND request_id=?')
        .pluck().get(storeId,input.requestId);
      if (prior) {
        if (prior!==digest) throw new ConflictException('Invoice request already used');
        return false;
      }
      const receipt=this.get(id,userId);
      if (!receipt.awaitingInvoice || receipt.supplierId!==input.supplierId)
        throw new ConflictException('This receipt is not awaiting an invoice for this dealer');
      if (input.invoiceDate>indiaDate()) throw new BadRequestException('Invoice date cannot be in the future');
      const key=this.checkedReference(storeId,input,id);
      const lines=receipt.lines.filter(l=>l.quantity>0);
      const prices=new Map(input.lines.map(l=>[l.variantId,l]));
      if (lines.length!==prices.size || lines.some(l=>{
        const p=prices.get(l.variantId);
        return !p || p.quantity!==l.quantity || (p.bonus??0)!==(l.bonus??0);
      })) throw new ConflictException('Invoice items must match the receipt');
      const total=input.lines.reduce((sum,l)=>sum+invoiceLineTotal(l),0);
      const at=new Date().toISOString();
      this.db.prepare('INSERT INTO linked_invoices VALUES(?,?,?,?,?,?,?,?,?,?,?)')
        .run(id,storeId,input.supplierId,input.requestId,digest,input.invoiceNumber,key,input.invoiceDate,total,at,actor);
      const add=this.db.prepare('INSERT INTO linked_invoice_items VALUES(?,?,?,?,?,?,?,?)');
      for(const line of lines) {
        const p=prices.get(line.variantId)!;
        add.run(line.id,id,p.unitCostPaise,p.discount??0,p.freight??0,p.cgst??0,p.sgst??0,p.igst??0);
      }
      if (input.invoicePhoto) {
        const photo=validatedPhoto(input.invoicePhoto);
        this.db.prepare("INSERT INTO purchase_photos VALUES(?,'image/jpeg',?,?,?,?)")
          .run(id,photo,checksum(photo),at,actor);
        this.store.audit(actor,'purchase.photo.attach',id);
      }
      // Clear the receipt estimate, applying only the value difference to inventory.
      const entry=randomUUID(),delta=total-receipt.totalPaise;
      this.db.prepare("INSERT INTO journal_entries VALUES(?,?,'supplier_invoice',?,?,?)").run(entry,storeId,id,at,actor);
      const post=this.db.prepare('INSERT INTO journal_lines(entry_id,account,supplier_id,debit_paise,credit_paise) VALUES(?,?,?,?,?)');
      post.run(entry,'goods_received_not_invoiced',input.supplierId,receipt.totalPaise,0);
      if (delta) post.run(entry,'inventory',null,Math.max(0,delta),Math.max(0,-delta));
      post.run(entry,'supplier_payable',input.supplierId,0,total);
      this.store.audit(actor,'purchase.invoice',id);
      if (input.payment) this.postPayment(id,{requestId:'invoice:'+id,payment:input.payment},storeId,actor);
      return true;
    })();
    if (created) this.store.bump();
    return this.get(id,userId);
  }

  confirm(input: ConfirmPurchase, userId: string, actor: string): PurchaseReceipt {
    const storeId = this.storeId(userId);
    const digest = createHash('sha256').update(JSON.stringify(input)).digest('hex');
    let created = false;
    const id = this.db.transaction(() => {
      const existing = this.db.prepare('SELECT id,request_hash FROM delivery_history WHERE store_id=? AND request_id=?').get(storeId,input.requestId) as { id: string; request_hash: string } | undefined;
      if (existing) {
        if (existing.request_hash !== digest) throw new ConflictException('Request already confirmed with different details; open purchase history');
        return existing.id;
      }
      if (input.orderId) {
        const order = this.order(input.orderId,storeId);
        if (order.supplierId !== input.supplierId || !['confirmed','partial'].includes(order.state))
          throw new ConflictException('Order cannot be received for this dealer or status');
        for (const line of input.lines) {
          const item = order.lines.find(l => l.variantId === line.variantId);
          if (!item || line.quantity + (line.rejection?.quantity ?? 0) > item.quantity - item.received)
            throw new ConflictException('Item or quantity exceeds the outstanding order');
        }
      }
      if (input.invoiceDate > indiaDate()) throw new BadRequestException('Invoice date cannot be in the future');
      const supplier = this.db.prepare('SELECT name FROM suppliers WHERE id=? AND store_id=? AND active=1').pluck().get(input.supplierId,storeId);
      if (typeof supplier !== 'string') throw new BadRequestException('Choose an active dealer');
      const invoiceKey=this.checkedReference(storeId,input);
      const photo=input.invoicePhoto ? validatedPhoto(input.invoicePhoto) : undefined;
      const total = input.lines.reduce((n,l)=>n + invoiceLineTotal(l),0);
      const quantity = input.lines.reduce((n,l)=>n+l.quantity+(l.bonus ?? 0),0);
      const at = new Date().toISOString(), purchase = randomUUID();
      const header=[purchase,storeId,input.supplierId,supplier,input.requestId,digest,input.invoiceNumber,invoiceKey,
        input.invoiceDate,at,actor,input.orderId ?? null];
      if (quantity===0) {
        // A refusal is evidence of delivery, never a financial purchase.
        this.db.prepare(`INSERT INTO rejected_deliveries(id,store_id,supplier_id,supplier_name,request_id,request_hash,
          invoice_number,invoice_key,invoice_date,received_at,actor,order_id,photo,sha256) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
          .run(...header,photo ?? null,photo ? checksum(photo) : null);
      } else {
        this.db.prepare(`INSERT INTO purchases(id,store_id,supplier_id,supplier_name,request_id,request_hash,invoice_number,
          invoice_key,invoice_date,received_at,actor,order_id,total_paise,quantity,invoice_later) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
          .run(...header,total,quantity,input.invoiceLater ? 1:0);
        if (photo) this.db.prepare("INSERT INTO purchase_photos VALUES(?,'image/jpeg',?,?,?,?)")
          .run(purchase,photo,checksum(photo),at,actor);
      }
      if (photo) this.store.audit(actor,'purchase.photo.attach',purchase);
      for (const line of input.lines) {
        const v = this.db.prepare(variantSelect + ' WHERE v.id=?').get(storeId,line.variantId) as VariantRow | undefined;
        if (!v?.receivable) throw new BadRequestException('Choose an active product variant');
        const received=line.quantity+(line.bonus ?? 0);
        if (v.available + received > 1_000_000_000) throw new BadRequestException('Stock exceeds supported quantity');
        const item = randomUUID(), batch = randomUUID();
        const hsn=this.db.prepare('SELECT p.hsn FROM products p JOIN variants v ON v.product_id=p.id WHERE v.id=?').pluck().get(v.variantId);
        if (line.quantity===0) {
          if (!line.rejection) throw new BadRequestException('Rejected quantity and reason required');
          this.db.prepare('INSERT INTO rejected_variants VALUES(?,?,?,?,?,?,?,?,?,?,?)')
            .run(item,quantity ? purchase : null,quantity ? null : purchase,v.variantId,v.productName,v.sku,v.size,v.color,
              hsn,line.rejection.quantity,line.rejection.reason);
          this.store.audit(actor,'purchase.reject',item);
          continue;
        }
        this.db.prepare('INSERT INTO purchase_items VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
          .run(item,purchase,v.variantId,v.productName,v.sku,v.size,v.color,line.quantity,line.unitCostPaise,line.quantity*line.unitCostPaise,
            line.bonus ?? 0,line.discount ?? 0,line.freight ?? 0,line.cgst ?? 0,line.sgst ?? 0,line.igst ?? 0,hsn);
        if (line.rejection) {
          this.db.prepare('INSERT INTO purchase_rejections VALUES(?,?,?)').run(item,line.rejection.quantity,line.rejection.reason);
          this.store.audit(actor,'purchase.reject',item);
        }
        this.db.prepare('INSERT INTO purchase_batches VALUES(?,?,?,?,?)').run(batch,item,v.variantId,received,received);
        this.db.prepare(`INSERT INTO inventory_balances VALUES(?,?,?)
          ON CONFLICT(store_id,variant_id) DO UPDATE SET available_quantity=available_quantity+excluded.available_quantity`).run(storeId,v.variantId,received);
        this.db.prepare(`INSERT INTO stock_movements(store_id,variant_id,batch_id,source_type,source_id,bucket,quantity,at,actor)
          VALUES(?,?,?,'purchase',?,'available',?,?,?)`).run(storeId,v.variantId,batch,item,received,at,actor);
      }
      if (!quantity) {
        this.store.audit(actor,'delivery.reject',purchase);
        created=true;
        return purchase;
      }
      const entry = randomUUID();
      this.db.prepare("INSERT INTO journal_entries VALUES(?,?,'purchase',?,?,?)").run(entry,storeId,purchase,at,actor);
      const posting = this.db.prepare('INSERT INTO journal_lines(entry_id,account,supplier_id,debit_paise,credit_paise) VALUES(?,?,?,?,?)');
      posting.run(entry,'inventory',null,total,0);
      posting.run(entry,input.invoiceLater?'goods_received_not_invoiced':'supplier_payable',input.supplierId,0,total);
      this.store.audit(actor,input.invoiceLater?'purchase.receive':'purchase.confirm',purchase);
      if (input.payment) this.postPayment(purchase,{requestId:'receipt:'+purchase,payment:input.payment},storeId,actor);
      created = true;
      return purchase;
    })();
    if (created) this.store.bump();
    return this.get(id,userId);
  }
}
