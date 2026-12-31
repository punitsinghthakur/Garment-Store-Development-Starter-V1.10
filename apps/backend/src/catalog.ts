import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import type { Database, Statement } from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import {
  IMPORT_COLUMNS,
  MAX_IMPORT_ROWS,
  MAX_VARIANTS,
  PAGE_SIZE,
  internalBarcode,
  isInternalBarcode,
  normalizeBarcode,
  parseCsv,
  parseRupees,
  productSchema,
  variantSchema,
  type Barcode,
  type ImportPreview,
  type Permission,
  type PriceChange,
  type PriceInput,
  type Product,
  type ProductInput,
  type ProductPage,
  type ProductSummary,
  type ScanResult,
  type Term,
  type TermKind,
  type Variant,
  type VariantInput,
  type StockMovement,
  type VariantDealer,
  type ProductSource,
  type VariantStock,
  type galleryQuerySchema,
  type VariantListItem,
  type VariantPage,
  type createProductSchema,
  type productQuerySchema,
  type updateProductSchema,
  type updateVariantSchema,
  SIZE_RULE,
  isGarmentSize,
  sizeOrder,
  tidySize,
} from '@garment/contracts';
import type { Store } from './store';
import { checkPicture } from './accounts';

const now = () => new Date().toISOString();
const key = (...parts: string[]) => parts.map((p) => p.toLowerCase()).join('\u0000');

/** Who is asking: decides which price fields they may see and change. */
export interface Viewer {
  actor: string;
  can(permission: Permission): boolean;
}
const seesFloor = (v: Viewer) => v.can('price.manage') || v.can('catalog.manage');

interface VariantRow extends Omit<Variant, 'active' | 'barcodes'> {
  productId: string;
  active: number;
  floorPaise: number | null;
  costPaise: number | null;
}
const VARIANT = `SELECT v.id, v.product_id AS productId, coalesce(s.name, '') AS size, coalesce(c.name, '') AS color, v.sku,
  v.mrp_paise AS mrpPaise, v.price_paise AS pricePaise, v.floor_paise AS floorPaise, v.cost_paise AS costPaise, v.active, v.version
  FROM variants v LEFT JOIN catalog_terms s ON s.id = v.size_id LEFT JOIN catalog_terms c ON c.id = v.color_id`;

/** Rolls the import transaction back after counting what it would do. */
class PreviewOnly extends Error {}

export class CatalogService {
  constructor(private readonly store: Store) {}
  private get db() {
    return this.store.db;
  }
  // Preparing a statement costs more than running it, and an import runs a dozen per row.
  private prepared: { db?: Database; statements: Map<string, Statement> } = { statements: new Map() };
  private sql(text: string): Statement {
    // Restoring a backup opens a new database; statements of the old one are useless then.
    if (this.prepared.db !== this.db) this.prepared = { db: this.db, statements: new Map() };
    let statement = this.prepared.statements.get(text);
    if (!statement) this.prepared.statements.set(text, (statement = this.db.prepare(text)));
    return statement;
  }

  // ---- lists: category, brand, size, colour ----
  terms(): Term[] {
    return this.sql('SELECT id, kind, name, parent_id AS parentId FROM catalog_terms ORDER BY kind, sort, name')
      .all() as Term[];
  }
  renameTerm(id: string, typed: string, actor: string) {
    const term = this.terms().find((t) => t.id === id);
    if (!term) throw new NotFoundException('Not found');
    const name = term.kind === 'size' ? tidySize(typed) : typed;
    if (term.kind === 'size' && !isGarmentSize(name)) throw new BadRequestException(SIZE_RULE);
    const taken = this.terms().some(
      (t) => t.id !== id && t.kind === term.kind && t.parentId === term.parentId && key(t.name) === key(name),
    );
    if (taken) throw new ConflictException('This name is already in the list');
    this.db.transaction(() => {
      this.sql('UPDATE catalog_terms SET name = ?, name_key = ?, sort = ? WHERE id = ?').run(name, key(name), term.kind === 'size' ? sizeOrder(name) : 0, id);
      this.store.audit(actor, 'term.rename', `${term.kind}: ${term.name} → ${name}`);
    })();
    this.store.bump();
  }
  /** Finds the name ignoring case, or adds it. */
  private term(kind: TermKind, name: string, parentId: string | null = null): string | null {
    if (!name) return null;
    const found = this.sql(`SELECT id, name FROM catalog_terms WHERE kind = ? AND name_key = ? AND coalesce(parent_id, '') = ?`)
      .get(kind, key(name), parentId ?? '') as { id: string } | undefined;
    if (found) return found.id;
    const id = randomUUID();
    this.sql('INSERT INTO catalog_terms (id, kind, name, name_key, parent_id, sort) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, kind, name, key(name), parentId, kind === 'size' ? sizeOrder(name) : 0);
    return id;
  }

  // ---- reading ----
  /** Newest product first, because that is how a shop remembers its stock. */
  gallery(q: z.infer<typeof galleryQuerySchema>): ProductPage {
    return this.search({ ...q, status: 'active' }, q.stock);
  }
  /** `gallery` replaces the status filter: only products with a photo, whether for sale or archived. */
  search({ q, category, status, page }: z.infer<typeof productQuerySchema>, gallery?: 'all' | 'in' | 'out'): ProductPage {
    const where = [gallery ? 'EXISTS (SELECT 1 FROM product_photos WHERE product_id = p.id)' : 'p.active = @active'];
    if (gallery && gallery !== 'all') where.push(`${gallery === 'out' ? 'NOT ' : ''}EXISTS (SELECT 1 FROM inventory_balances JOIN variants v ON v.id = variant_id
      WHERE v.product_id = p.id AND available_quantity > 0)`);
    if (category) where.push('(p.category_id = @category OR p.subcategory_id = @category)');
    if (q) {
      where.push(`(p.name LIKE @like ESCAPE '\\' OR b.name LIKE @like ESCAPE '\\' OR p.id IN (
        SELECT product_id FROM variants WHERE sku LIKE @like ESCAPE '\\'
        UNION SELECT product_id FROM variants JOIN barcodes ON variant_id = id WHERE code = @code))`);
    }
    const from = `FROM products p LEFT JOIN catalog_terms b ON b.id = p.brand_id LEFT JOIN catalog_terms c ON c.id = p.category_id
      WHERE ${where.join(' AND ')}`;
    const args = {
      active: Number(status === 'active'),
      category,
      like: `%${q.replace(/[\\%_]/g, '\\$&')}%`,
      code: normalizeBarcode(q),
    };
    const items = this.sql(
        `SELECT p.id, p.name, coalesce(c.name, '') AS category, coalesce(b.name, '') AS brand, p.active,
           (SELECT count(*) FROM variants WHERE product_id = p.id AND active = 1) AS variantCount,
           (SELECT coalesce(group_concat(name, ', ' ORDER BY sort, name), '') FROM (SELECT DISTINCT s.name, s.sort FROM variants v
              JOIN catalog_terms s ON s.id = v.size_id WHERE v.product_id = p.id AND v.active = 1)) AS sizes,
           (SELECT coalesce(sum(available_quantity), 0) FROM inventory_balances JOIN variants v ON v.id = variant_id WHERE v.product_id = p.id) AS stock,
           (SELECT coalesce(min(price_paise), 0) FROM variants WHERE product_id = p.id AND active = 1) AS minPricePaise,
           (SELECT coalesce(max(price_paise), 0) FROM variants WHERE product_id = p.id AND active = 1) AS maxPricePaise,
           (SELECT coalesce(min(sku), '') FROM variants WHERE product_id = p.id) AS sku,
           CASE WHEN EXISTS (SELECT 1 FROM product_photos WHERE product_id = p.id) THEN p.updated_at ELSE '' END AS photoVersion
         ${from} ORDER BY ${gallery ? 'p.rowid DESC' : 'p.name_key, p.id'} LIMIT ${PAGE_SIZE} OFFSET @offset`,
      )
      .all({ ...args, offset: page * PAGE_SIZE }) as (Omit<ProductSummary, 'active'> & { active: number })[];
    return {
      items: items.map((i) => ({ ...i, active: !!i.active })),
      total: this.sql(`SELECT count(*) ${from}`).pluck().get(args) as number,
    };
  }
  /** The product table: one line per size and colour. */
  rows({ q, category, status, page }: z.infer<typeof productQuerySchema>, viewer: Viewer): VariantPage {
    const where = [status === 'active' ? 'p.active AND v.active' : 'NOT (p.active AND v.active)'];
    if (category) where.push('(p.category_id = @category OR p.subcategory_id = @category)');
    if (q) {
      where.push(`(p.name LIKE @like ESCAPE '\\' OR b.name LIKE @like ESCAPE '\\' OR v.sku LIKE @like ESCAPE '\\'
        OR v.id IN (SELECT variant_id FROM barcodes WHERE code = @code))`);
    }
    const from = `FROM variants v JOIN products p ON p.id = v.product_id LEFT JOIN catalog_terms b ON b.id = p.brand_id WHERE ${where.join(' AND ')}`;
    const args = { category, like: `%${q.replace(/[\\%_]/g, '\\$&')}%`, code: normalizeBarcode(q) };
    const count = this.sql(`SELECT count(*) AS total, count(DISTINCT p.id) AS products ${from}`).get(args) as { total: number; products: number };
    const ids = this.sql(`SELECT v.id ${from.replace(' WHERE ', ' LEFT JOIN catalog_terms s ON s.id = v.size_id LEFT JOIN catalog_terms c ON c.id = v.color_id WHERE ')}
      ORDER BY p.name_key, p.id, c.name, s.sort, s.name, v.sku LIMIT ${PAGE_SIZE} OFFSET @offset`).pluck().all({ ...args, offset: page * PAGE_SIZE }) as string[];
    const products = new Map<string, Product>();
    const items = ids.map((id): VariantListItem => {
      const row = this.variant(id);
      let p = products.get(row.productId);
      if (!p) products.set(row.productId, (p = this.product(row.productId, viewer)));
      const more = this.sql(`SELECT (SELECT coalesce(sum(available_quantity), 0) FROM inventory_balances WHERE variant_id = @id) AS stock,
        (SELECT (total_paise-discount+freight+cgst+sgst+igst+(quantity+bonus)/2)/(quantity+bonus)
          FROM valued_purchase_items WHERE variant_id = @id ORDER BY sequence DESC LIMIT 1) AS lastCost,
        (SELECT CASE WHEN EXISTS (SELECT 1 FROM product_photos WHERE product_id = p.id) THEN p.updated_at ELSE '' END FROM products p WHERE p.id = @product) AS photoVersion`)
        .get({ id, product: row.productId }) as { stock: number; lastCost: number | null; photoVersion: string };
      const { id: _i, name, unit: _u, active, version: _v, hasPhoto: _h, variants, ...facts } = p;
      const variant = variants.find((v) => v.id === id)!;
      return {
        ...facts, ...variant, productId: row.productId, product: name, productActive: active, stock: more.stock, photoVersion: more.photoVersion,
        ...(viewer.can('cost.view') ? { costPaise: more.lastCost ?? variant.costPaise, expectedCostPaise: variant.costPaise } : {}),
      };
    });
    return { items, ...count };
  }
  movements(id: string): StockMovement[] {
    this.variant(id);
    return this.sql('SELECT id, at, source_type AS kind, bucket, quantity FROM stock_movements WHERE variant_id = ? ORDER BY id DESC LIMIT 200').all(id) as StockMovement[];
  }
  /** The caller has checked the administrator and the PIN. */
  dealersOf(id: string, actor: string): VariantDealer[] {
    const v = this.variant(id);
    this.store.audit(actor, 'dealer.reveal', v.sku);
    return this.sql(`SELECT r.id AS receipt, r.supplier_name AS name, s.phone, r.invoice_number AS invoiceNumber, r.invoice_date AS invoiceDate, i.quantity+i.bonus AS quantity
      FROM purchase_items i JOIN purchase_history r ON r.id = i.purchase_id JOIN suppliers s ON s.id = r.supplier_id WHERE i.variant_id = ? ORDER BY i.rowid DESC LIMIT 5`).all(id) as VariantDealer[];
  }
  /** Where a product was bought. The caller has already checked role and PIN. */
  sourcesOf(id: string, viewer: Viewer): ProductSource[] {
    this.store.audit(viewer.actor, 'dealer.reveal', this.product(id, viewer).name);
    const rows = this.sql(`SELECT i.variant_id AS variantId, s.id AS supplierId, s.active AS supplierActive, r.id AS receipt, r.supplier_name AS name, s.company, s.phone, s.address, r.invoice_number AS invoiceNumber, r.invoice_date AS invoiceDate,
        r.received_at AS receivedAt, i.size, i.color, i.quantity+i.bonus AS quantity, i.unit_cost_paise AS unitCostPaise, r.awaiting_invoice AS awaitingInvoice
      FROM valued_purchase_items i JOIN variants v ON v.id = i.variant_id JOIN purchase_history r ON r.id = i.purchase_id JOIN suppliers s ON s.id = r.supplier_id
      WHERE v.product_id = ? ORDER BY i.sequence DESC LIMIT 200`).all(id) as (Omit<ProductSource, 'awaitingInvoice' | 'supplierActive'> & { awaitingInvoice: number; supplierActive: number })[];
    return rows.map(({ unitCostPaise, awaitingInvoice, supplierActive, ...r }) => ({ ...r, supplierActive: !!supplierActive, awaitingInvoice: !!awaitingInvoice, ...(viewer.can('cost.view') ? { unitCostPaise } : {}) }));
  }
  stockOf(id: string): VariantStock[] {
    return this.sql(`SELECT v.id AS variantId, (SELECT coalesce(sum(available_quantity), 0) FROM inventory_balances WHERE variant_id = v.id) AS stock,
        coalesce(-sum(CASE WHEN m.source_type = 'sale' THEN m.quantity END), 0) AS sold,
        max(CASE WHEN m.source_type = 'purchase' THEN m.at END) AS lastReceived, max(CASE WHEN m.source_type = 'sale' THEN m.at END) AS lastSold
      FROM variants v LEFT JOIN stock_movements m ON m.variant_id = v.id WHERE v.product_id = ? GROUP BY v.id`).all(id) as VariantStock[];
  }
  product(id: string, viewer: Viewer): Product {
    const row = this.sql(
        `SELECT p.id, p.name, coalesce(c.name, '') AS category, coalesce(sc.name, '') AS subcategory, coalesce(b.name, '') AS brand,
           p.gender, p.fabric, p.design, p.season, p.unit, p.hsn, p.gst_rate AS gstRate, p.low_stock AS lowStock, p.active, p.version,
           EXISTS (SELECT 1 FROM product_photos WHERE product_id = p.id) AS hasPhoto
         FROM products p LEFT JOIN catalog_terms c ON c.id = p.category_id LEFT JOIN catalog_terms sc ON sc.id = p.subcategory_id
         LEFT JOIN catalog_terms b ON b.id = p.brand_id WHERE p.id = ?`,
      )
      .get(id) as (Omit<Product, 'active' | 'hasPhoto' | 'variants'> & { active: number; hasPhoto: number }) | undefined;
    if (!row) throw new NotFoundException('Product not found');
    const variants = this.sql(`${VARIANT} WHERE v.product_id = ? ORDER BY c.name, s.sort, s.name, v.sku`)
      .all(id) as VariantRow[];
    return { ...row, active: !!row.active, hasPhoto: !!row.hasPhoto, variants: variants.map((v) => this.show(v, viewer)) };
  }
  private show({ productId: _p, costPaise, floorPaise, ...v }: VariantRow, viewer: Viewer): Variant {
    return {
      ...v,
      active: !!v.active,
      barcodes: this.sql('SELECT code, kind FROM barcodes WHERE variant_id = ? ORDER BY kind, code')
        .all(v.id) as Barcode[],
      ...(seesFloor(viewer) ? { floorPaise } : {}),
      ...(viewer.can('cost.view') ? { costPaise } : {}),
    };
  }
  scan(code: string): ScanResult {
    const row = this.sql(
        `SELECT bc.code, v.id AS variantId, p.id AS productId, p.name AS product, coalesce(b.name, '') AS brand,
           coalesce(s.name, '') AS size, coalesce(c.name, '') AS color, v.sku, v.mrp_paise AS mrpPaise, v.price_paise AS pricePaise,
           v.active AND p.active AS active,
           (SELECT coalesce(sum(available_quantity),0) FROM inventory_balances WHERE variant_id=v.id) AS stock
         FROM barcodes bc JOIN variants v ON v.id = bc.variant_id JOIN products p ON p.id = v.product_id
         LEFT JOIN catalog_terms b ON b.id = p.brand_id LEFT JOIN catalog_terms s ON s.id = v.size_id
         LEFT JOIN catalog_terms c ON c.id = v.color_id WHERE bc.code = ?`,
      )
      .get(normalizeBarcode(code)) as (Omit<ScanResult, 'active'> & { active: number }) | undefined;
    if (!row) throw new NotFoundException('Unknown barcode');
    return { ...row, active: !!row.active };
  }

  // ---- products ----
  create(input: z.infer<typeof createProductSchema>, viewer: Viewer): Product {
    const id = this.db.transaction(() => {
      const done = this.sql('SELECT id FROM products WHERE request_id = ?').pluck().get(input.requestId);
      if (done) return done as string;
      const made = this.insertProduct(input.product, input.requestId, viewer.actor);
      for (const v of input.variants) this.insertVariant(made, v, viewer);
      return made;
    })();
    this.store.bump();
    return this.product(id, viewer);
  }
  private insertProduct(p: ProductInput, requestId: string, actor: string): string {
    const id = randomUUID();
    this.sql(
        `INSERT INTO products (id, request_id, name, name_key, category_id, subcategory_id, brand_id, gender, fabric, design, season, unit, hsn, gst_rate, low_stock, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, requestId, ...this.productCells(p), now(), now());
    this.store.audit(actor, 'product.create', p.name);
    return id;
  }
  private productCells(p: ProductInput) {
    const category = this.term('category', p.category);
    const sub = this.term('category', p.subcategory, category);
    return [p.name, key(p.name), category, sub, this.term('brand', p.brand), p.gender, p.fabric, p.design, p.season, p.unit, p.hsn, p.gstRate, p.lowStock];
  }
  update(id: string, { version, product, active }: z.infer<typeof updateProductSchema>, viewer: Viewer): Product {
    this.db.transaction(() => {
      const before = this.product(id, viewer);
      const r = this.sql(
          `UPDATE products SET name = ?, name_key = ?, category_id = ?, subcategory_id = ?, brand_id = ?, gender = ?, fabric = ?,
             design = ?, season = ?, unit = ?, hsn = ?, gst_rate = ?, low_stock = ?, active = ?, updated_at = ?, version = version + 1 WHERE id = ? AND version = ?`,
        )
        .run(...this.productCells(product), Number(active), now(), id, version);
      if (r.changes === 0) throw stale();
      const action = before.active === active ? 'product.update' : active ? 'product.restore' : 'product.archive';
      this.store.audit(viewer.actor, action, product.name);
    })();
    this.store.bump();
    return this.product(id, viewer);
  }
  photo(id: string): string {
    return (this.sql('SELECT data FROM product_photos WHERE product_id = ?').pluck().get(id) as string) ?? '';
  }
  setPhoto(id: string, photo: string, viewer: Viewer) {
    checkPicture(photo);
    this.product(id, viewer);
    this.db.transaction(() => {
      if (photo) this.sql('INSERT OR REPLACE INTO product_photos VALUES (?, ?)').run(id, photo);
      else this.sql('DELETE FROM product_photos WHERE product_id = ?').run(id);
      this.sql('UPDATE products SET updated_at = ? WHERE id = ?').run(now(), id);
      this.store.audit(viewer.actor, photo ? 'product.photo' : 'product.photo.remove', id);
    })();
    this.store.bump();
  }

  // ---- variants ----
  addVariants(productId: string, variants: VariantInput[], viewer: Viewer): Product {
    this.db.transaction(() => {
      const product = this.product(productId, viewer);
      if (product.variants.length + variants.length > MAX_VARIANTS) throw new BadRequestException('Too many variants for one product');
      for (const v of variants) this.insertVariant(productId, v, viewer);
      this.store.audit(viewer.actor, 'variant.create', `${product.name}: ${variants.length}`);
    })();
    this.store.bump();
    return this.product(productId, viewer);
  }
  private insertVariant(productId: string, v: VariantInput, viewer: Viewer) {
    if (v.costPaise != null && !viewer.can('cost.view')) throw new ForbiddenException('You may not set the purchase cost');
    const sizeId = this.term('size', v.size);
    const colorId = this.term('color', v.color);
    const name = [v.size, v.color].filter(Boolean).join(' / ') || '-';
    if (this.findVariant(productId, sizeId, colorId)) throw new ConflictException(`This size and colour already exists: ${name}`);
    const n = this.nextNumber();
    const id = randomUUID();
    const sku = v.sku || this.freeSku(n);
    if (this.skuTaken(sku)) throw new ConflictException(`This SKU is already used: ${sku}`);
    this.sql(
        `INSERT INTO variants (id, product_id, size_id, color_id, sku, mrp_paise, price_paise, floor_paise, cost_paise, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, productId, sizeId, colorId, sku, v.mrpPaise, v.pricePaise, v.floorPaise, v.costPaise ?? null, now(), now());
    this.sql(`INSERT INTO barcodes VALUES (?, ?, 'internal', ?)`).run(internalBarcode(n), id, now());
    if (v.barcode) this.mapBarcode(id, v.barcode);
    this.recordPrice(id, 'First price', viewer.actor);
  }
  private findVariant(productId: string, sizeId: string | null, colorId: string | null) {
    return this.sql(`SELECT id FROM variants WHERE product_id = ? AND coalesce(size_id, '') = ? AND coalesce(color_id, '') = ?`)
      .pluck()
      .get(productId, sizeId ?? '', colorId ?? '') as string | undefined;
  }
  private nextNumber(): number {
    return this.sql(`UPDATE sequences SET value = value + 1 WHERE name = 'variant' RETURNING value`)
      .pluck()
      .get() as number;
  }
  private skuTaken = (sku: string) => !!this.sql('SELECT 1 FROM variants WHERE sku = ?').get(sku);
  private freeSku(n: number): string {
    let sku = `G${String(n).padStart(6, '0')}`;
    while (this.skuTaken(sku)) sku += 'X'; // someone typed this SKU by hand earlier
    return sku;
  }
  updateVariant(id: string, { version, sku, active }: z.infer<typeof updateVariantSchema>, viewer: Viewer): Product {
    const before = this.variant(id);
    this.db.transaction(() => {
      if (sku !== before.sku && this.skuTaken(sku)) throw new ConflictException(`This SKU is already used: ${sku}`);
      const r = this.sql('UPDATE variants SET sku = ?, active = ?, updated_at = ?, version = version + 1 WHERE id = ? AND version = ?')
        .run(sku, Number(active), now(), id, version);
      if (r.changes === 0) throw stale();
      this.store.audit(viewer.actor, 'variant.update', `${before.sku} → ${sku}, active ${!!before.active} → ${active}`);
    })();
    this.store.bump();
    return this.product(before.productId, viewer);
  }
  /** The lasting default price. Changing the price on one bill is part of billing and never comes here. */
  updatePrice(id: string, version: number, price: PriceInput, viewer: Viewer): Product {
    if (price.costPaise !== undefined && !viewer.can('cost.view')) throw new ForbiddenException('You may not set the purchase cost');
    const before = this.variant(id);
    this.db.transaction(() => {
      const r = this.sql(
          `UPDATE variants SET mrp_paise = ?, price_paise = ?, floor_paise = ?, cost_paise = ?, updated_at = ?, version = version + 1
           WHERE id = ? AND version = ?`,
        )
        .run(price.mrpPaise, price.pricePaise, price.floorPaise,
          price.costPaise === undefined ? before.costPaise : price.costPaise, now(), id, version);
      if (r.changes === 0) throw stale();
      this.recordPrice(id, price.reason, viewer.actor);
      this.store.audit(viewer.actor, 'price.change', `${before.sku}: ${before.pricePaise} → ${price.pricePaise} paise`);
    })();
    this.store.bump();
    return this.product(before.productId, viewer);
  }
  private recordPrice(id: string, reason: string, actor: string) {
    this.sql(
        `INSERT INTO price_history (variant_id, at, actor, mrp_paise, price_paise, floor_paise, cost_paise, reason)
         SELECT id, ?, ?, mrp_paise, price_paise, floor_paise, cost_paise, ? FROM variants WHERE id = ?`,
      )
      .run(now(), actor, reason, id);
  }
  priceHistory(id: string, viewer: Viewer): PriceChange[] {
    const rows = this.sql(
        `SELECT h.at, coalesce(u.username, h.actor) AS actor, h.mrp_paise AS mrpPaise, h.price_paise AS pricePaise,
           h.floor_paise AS floorPaise, h.cost_paise AS costPaise, h.reason
         FROM price_history h LEFT JOIN users u ON h.actor = 'user:' || u.id WHERE variant_id = ? ORDER BY h.id DESC LIMIT 200`,
      )
      .all(id) as PriceChange[];
    return rows.map(({ costPaise, ...r }) => (viewer.can('cost.view') ? { ...r, costPaise } : r));
  }
  private variant(id: string): VariantRow {
    const row = this.sql(`${VARIANT} WHERE v.id = ?`).get(id) as VariantRow | undefined;
    if (!row) throw new NotFoundException('Variant not found');
    return row;
  }

  // ---- barcodes ----
  addBarcode(variantId: string, code: string, viewer: Viewer): Product {
    const v = this.variant(variantId);
    this.db.transaction(() => {
      this.mapBarcode(variantId, code);
      this.store.audit(viewer.actor, 'barcode.add', `${v.sku}: ${code}`);
    })();
    this.store.bump();
    return this.product(v.productId, viewer);
  }
  private mapBarcode(variantId: string, code: string) {
    if (isInternalBarcode(code)) {
      throw new BadRequestException('Codes starting with 2 are kept for the shop’s own labels');
    }
    const used = this.sql('SELECT v.sku FROM barcodes JOIN variants v ON v.id = variant_id WHERE code = ?')
      .pluck()
      .get(code) as string | undefined;
    if (used) throw new ConflictException(`This barcode already belongs to ${used}`);
    this.sql(`INSERT INTO barcodes VALUES (?, ?, 'manufacturer', ?)`).run(code, variantId, now());
  }
  /** Only a wrongly mapped manufacturer code can go; the shop's own code may be on printed labels. */
  removeBarcode(code: string, viewer: Viewer): Product {
    const row = this.sql('SELECT variant_id AS id, kind FROM barcodes WHERE code = ?').get(code) as
      | { id: string; kind: string }
      | undefined;
    if (!row) throw new NotFoundException('Unknown barcode');
    if (row.kind === 'internal') throw new BadRequestException('The shop barcode cannot be removed');
    const v = this.variant(row.id);
    this.db.transaction(() => {
      this.sql('DELETE FROM barcodes WHERE code = ?').run(code);
      this.store.audit(viewer.actor, 'barcode.remove', `${v.sku}: ${code}`);
    })();
    this.store.bump();
    return this.product(v.productId, viewer);
  }

  // ---- CSV import: everything or nothing ----
  importCsv(csv: string, viewer: Viewer, requestId?: string): ImportPreview {
    const result: ImportPreview = { rows: 0, newProducts: 0, newVariants: 0, skipped: 0, errors: [] };
    const { rows, at } = readImport(csv);
    result.rows = rows.length;
    try {
      this.db.transaction(() => {
        const doneKey = `import:${requestId}`;
        const done = requestId && this.store.setting(doneKey);
        if (done) {
          Object.assign(result, JSON.parse(done));
          return;
        }
        const seen = new Set<string>();
        for (const { line, cells } of rows) {
          try {
            this.importRow((c) => (cells[at[c]] ?? '').trim(), seen, result, viewer);
          } catch (e) {
            if (result.errors.length < 200) result.errors.push({ line, message: explain(e) });
          }
        }
        if (!requestId || result.errors.length > 0) throw new PreviewOnly();
        this.store.setSetting(doneKey, JSON.stringify(result));
        this.store.audit(viewer.actor, 'catalog.import', `${result.newProducts} products, ${result.newVariants} variants, ${result.skipped} skipped`);
      })();
    } catch (e) {
      if (!(e instanceof PreviewOnly)) throw e;
      if (requestId) throw new BadRequestException('The file has errors; nothing was imported');
      return result;
    }
    this.store.bump();
    return result;
  }
  private importRow(cell: (c: (typeof IMPORT_COLUMNS)[number]) => string, seen: Set<string>, result: ImportPreview, viewer: Viewer) {
    const money = (c: 'mrp' | 'price' | 'lowest_price' | 'cost', required: boolean) => {
      const text = cell(c);
      if (!text && !required) return null;
      const value = parseRupees(text);
      if (value === null) throw new BadRequestException(`${c}: "${text}" is not an amount`);
      return value;
    };
    const barcode = cell('barcode');
    if (/^\d(\.\d+)?E\+?\d+$/i.test(barcode)) {
      throw new BadRequestException('barcode: Excel has shortened this number; format the column as Text');
    }
    const product = productSchema.parse({
      name: cell('product'), category: cell('category'), subcategory: cell('subcategory'), brand: cell('brand'),
      gender: cell('gender').toLowerCase(), fabric: cell('fabric'), design: cell('design'), season: cell('season'),
      unit: cell('unit') || 'pcs', hsn: cell('hsn'),
      gstRate: cell('gst') ? Number(cell('gst').replace(/%$/, '')) : null, lowStock: cell('low_stock') ? Number(cell('low_stock')) : null,
    });
    const mrpPaise = money('mrp', true);
    const variant = variantSchema.parse({
      size: cell('size'), color: cell('color'), sku: cell('sku'), barcode, mrpPaise,
      pricePaise: cell('price') ? money('price', true) : mrpPaise,
      floorPaise: money('lowest_price', false), costPaise: money('cost', false),
    });
    const same = key(product.name, product.brand, variant.size, variant.color);
    if (seen.has(same)) throw new BadRequestException('This size and colour is repeated in the file');
    seen.add(same);

    const brandId = this.term('brand', product.brand);
    let productId = this.sql(`SELECT id FROM products WHERE name_key = ? AND coalesce(brand_id, '') = ? ORDER BY active DESC, created_at LIMIT 1`)
      .pluck()
      .get(key(product.name), brandId ?? '') as string | undefined;
    if (!productId) {
      productId = this.insertProduct(product, randomUUID(), viewer.actor);
      result.newProducts++;
    } else if (this.findVariant(productId, this.term('size', variant.size), this.term('color', variant.color))) {
      result.skipped++;
      return;
    }
    if ((this.sql('SELECT count(*) FROM variants WHERE product_id = ?').pluck().get(productId) as number) >= MAX_VARIANTS) {
      throw new BadRequestException('Too many variants for one product');
    }
    this.insertVariant(productId, variant, viewer);
    result.newVariants++;
  }
}

const stale = () => new ConflictException('This was changed by someone else; open it again');

function readImport(csv: string) {
  let table;
  try {
    table = parseCsv(csv);
  } catch (e) {
    throw new BadRequestException((e as Error).message);
  }
  const header = table.shift()?.cells.map((h) => h.trim().toLowerCase()) ?? [];
  const unknown = header.filter((h) => h && !(IMPORT_COLUMNS as readonly string[]).includes(h));
  if (unknown.length) throw new BadRequestException(`Unknown columns: ${unknown.join(', ')}`);
  if (new Set(header).size !== header.length) throw new BadRequestException('A column appears twice');
  if (!header.includes('product') || !header.includes('mrp')) throw new BadRequestException('Columns "product" and "mrp" are needed');
  if (table.length === 0) throw new BadRequestException('The file has no rows');
  if (table.length > MAX_IMPORT_ROWS) throw new BadRequestException(`At most ${MAX_IMPORT_ROWS} rows at a time`);
  const at = Object.fromEntries(IMPORT_COLUMNS.map((c) => [c, header.indexOf(c)])) as Record<(typeof IMPORT_COLUMNS)[number], number>;
  return { rows: table, at };
}
function explain(e: unknown): string {
  const issues = (e as { issues?: { path: PropertyKey[]; message: string }[] }).issues;
  return issues ? issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') : (e as Error).message;
}
