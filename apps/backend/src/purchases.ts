import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { STOCK_PAGE_SIZE, type ConfirmPurchase, type PurchaseLine, type PurchasePage, type PurchaseReceipt, type PurchaseSummary, type StockItem, type StockPage, type stockQuerySchema } from '@garment/contracts';
import type { z } from 'zod';
import type { Store } from './store';

type Query = z.infer<typeof stockQuerySchema>;
type VariantRow = Omit<StockItem, 'receivable'> & { receivable: number };
const variantSelect = `SELECT v.id AS variantId, p.name AS productName, v.sku, coalesce(sz.name,'') AS size,
  coalesce(cl.name,'') AS color, coalesce(b.available_quantity,0) AS available,
  (v.active=1 AND p.active=1) AS receivable FROM variants v JOIN products p ON p.id=v.product_id
  LEFT JOIN catalog_terms sz ON sz.id=v.size_id LEFT JOIN catalog_terms cl ON cl.id=v.color_id
  LEFT JOIN inventory_balances b ON b.variant_id=v.id AND b.store_id=?`;
const purchaseSelect = `SELECT id, supplier_id AS supplierId, supplier_name AS supplierName, invoice_number AS invoiceNumber,
  invoice_date AS invoiceDate, received_at AS receivedAt, total_paise AS totalPaise, quantity FROM purchases`;
const indiaDate = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

export class PurchaseService {
  constructor(private readonly store: Store) {}
  private get db() { return this.store.db; }
  private storeId(userId: string): string {
    const id = this.db.prepare('SELECT store_id FROM users WHERE id=? AND active=1').pluck().get(userId);
    if (typeof id !== 'string') throw new ForbiddenException();
    return id;
  }
  stock(q: Query, userId: string): StockPage {
    const storeId = this.storeId(userId);
    const where = ` WHERE ((v.active=1 AND p.active=1) OR coalesce(b.available_quantity,0)>0)
      AND (?='' OR instr(lower(p.name),lower(?))>0 OR instr(lower(v.sku),lower(?))>0
      OR instr(lower(coalesce(sz.name,'')),lower(?))>0 OR instr(lower(coalesce(cl.name,'')),lower(?))>0
      OR EXISTS (SELECT 1 FROM barcodes bc WHERE bc.variant_id=v.id AND instr(bc.code,?)>0))`;
    const params = [storeId, ...Array(6).fill(q.q)];
    const total = this.db.prepare('SELECT count(*) FROM (' + variantSelect + where + ')').pluck().get(...params) as number;
    const rows = this.db.prepare(variantSelect + where + ' ORDER BY p.name COLLATE NOCASE,p.id,cl.name,sz.sort,sz.name,v.sku LIMIT ? OFFSET ?')
      .all(...params, STOCK_PAGE_SIZE, q.page * STOCK_PAGE_SIZE) as VariantRow[];
    return { total, items: rows.map(r => ({ ...r, receivable: !!r.receivable })) };
  }
  list(q: Query, userId: string): PurchasePage {
    const where = " WHERE store_id=? AND (?='' OR instr(lower(invoice_number),lower(?))>0 OR instr(lower(supplier_name),lower(?))>0)";
    const params = [this.storeId(userId), q.q, q.q, q.q];
    return {
      total: this.db.prepare('SELECT count(*) FROM purchases' + where).pluck().get(...params) as number,
      items: this.db.prepare(purchaseSelect + where + ' ORDER BY received_at DESC,id LIMIT ? OFFSET ?')
        .all(...params, STOCK_PAGE_SIZE, q.page * STOCK_PAGE_SIZE) as PurchaseSummary[],
    };
  }
  get(id: string, userId: string): PurchaseReceipt {
    const purchase = this.db.prepare(purchaseSelect + ' WHERE id=? AND store_id=?').get(id, this.storeId(userId)) as PurchaseSummary | undefined;
    if (!purchase) throw new NotFoundException('Purchase not found');
    const lines = this.db.prepare(`SELECT i.id, i.variant_id AS variantId,i.product_name AS productName,i.sku,i.size,i.color,i.quantity,
      i.unit_cost_paise AS unitCostPaise,i.total_paise AS totalPaise,b.id AS batchId
      FROM purchase_items i JOIN purchase_batches b ON b.purchase_item_id=i.id WHERE i.purchase_id=? ORDER BY i.rowid`).all(id) as PurchaseLine[];
    return { ...purchase, lines };
  }
  confirm(input: ConfirmPurchase, userId: string, actor: string): PurchaseReceipt {
    const storeId = this.storeId(userId);
    const digest = createHash('sha256').update(JSON.stringify(input)).digest('hex');
    let created = false;
    const id = this.db.transaction(() => {
      const existing = this.db.prepare('SELECT id,request_hash FROM purchases WHERE store_id=? AND request_id=?').get(storeId,input.requestId) as { id: string; request_hash: string } | undefined;
      if (existing) {
        if (existing.request_hash !== digest) throw new ConflictException('Request already confirmed with different details; open purchase history');
        return existing.id;
      }
      if (input.invoiceDate > indiaDate()) throw new BadRequestException('Invoice date cannot be in the future');
      const supplier = this.db.prepare('SELECT name FROM suppliers WHERE id=? AND store_id=? AND active=1').pluck().get(input.supplierId,storeId);
      if (typeof supplier !== 'string') throw new BadRequestException('Choose an active dealer');
      const invoiceKey = input.invoiceNumber.normalize('NFKC').toLowerCase().replace(/\s+/g,' ');
      if (this.db.prepare('SELECT 1 FROM purchases WHERE store_id=? AND supplier_id=? AND invoice_key=?').get(storeId,input.supplierId,invoiceKey))
        throw new ConflictException('This supplier invoice was already received');
      const total = input.lines.reduce((n,l)=>n + l.quantity*l.unitCostPaise,0);
      const quantity = input.lines.reduce((n,l)=>n+l.quantity,0);
      const at = new Date().toISOString(), purchase = randomUUID();
      this.db.prepare(`INSERT INTO purchases(id,store_id,supplier_id,supplier_name,request_id,request_hash,invoice_number,invoice_key,invoice_date,received_at,actor,total_paise,quantity)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(purchase,storeId,input.supplierId,supplier,input.requestId,digest,input.invoiceNumber,invoiceKey,input.invoiceDate,at,actor,total,quantity);
      for (const line of input.lines) {
        const v = this.db.prepare(variantSelect + ' WHERE v.id=?').get(storeId,line.variantId) as VariantRow | undefined;
        if (!v?.receivable) throw new BadRequestException('Choose an active product variant');
        if (v.available + line.quantity > 1_000_000_000) throw new BadRequestException('Stock exceeds supported quantity');
        const item = randomUUID(), batch = randomUUID();
        this.db.prepare('INSERT INTO purchase_items VALUES(?,?,?,?,?,?,?,?,?,?)')
          .run(item,purchase,v.variantId,v.productName,v.sku,v.size,v.color,line.quantity,line.unitCostPaise,line.quantity*line.unitCostPaise);
        this.db.prepare('INSERT INTO purchase_batches VALUES(?,?,?,?,?)').run(batch,item,v.variantId,line.quantity,line.quantity);
        this.db.prepare(`INSERT INTO inventory_balances VALUES(?,?,?)
          ON CONFLICT(store_id,variant_id) DO UPDATE SET available_quantity=available_quantity+excluded.available_quantity`).run(storeId,v.variantId,line.quantity);
        this.db.prepare(`INSERT INTO stock_movements(store_id,variant_id,batch_id,source_type,source_id,bucket,quantity,at,actor)
          VALUES(?,?,?,'purchase',?,'available',?,?,?)`).run(storeId,v.variantId,batch,item,line.quantity,at,actor);
      }
      const entry = randomUUID();
      this.db.prepare("INSERT INTO journal_entries VALUES(?,?,'purchase',?,?,?)").run(entry,storeId,purchase,at,actor);
      const posting = this.db.prepare('INSERT INTO journal_lines(entry_id,account,supplier_id,debit_paise,credit_paise) VALUES(?,?,?,?,?)');
      posting.run(entry,'inventory',null,total,0);
      posting.run(entry,'supplier_payable',input.supplierId,0,total);
      this.store.audit(actor,'purchase.confirm',purchase);
      created = true;
      return purchase;
    })();
    if (created) this.store.bump();
    return this.get(id,userId);
  }
}
