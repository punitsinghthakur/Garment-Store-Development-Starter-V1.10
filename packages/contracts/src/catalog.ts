import { z } from 'zod';
import { SIZE_RULE, isGarmentSize, tidySize } from './garments';

// ---- money: always whole paise ----
export const MAX_PAISE = 1_000_000_000; // ₹1 crore for one piece
/** "1,299.50" → 129950. Null when it is not a plain amount with at most two decimals. */
export function parseRupees(text: string): number | null {
  const m = /^(?:₹\s*)?(\d{1,3}(?:,\d{2,3})*|\d+)(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!m) return null;
  const paise = Number(m[1].replaceAll(',', '')) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
  return paise <= MAX_PAISE ? paise : null;
}
export const rupeesInput = (paise: number | null | undefined) =>
  paise == null ? '' : `${Math.floor(paise / 100)}${paise % 100 ? `.${String(paise % 100).padStart(2, '0')}` : ''}`;
export const formatRupees = (paise: number) =>
  (paise / 100).toLocaleString('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: paise % 100 ? 2 : 0 });

// ---- barcodes ----
export function eanCheckDigit(twelve: string): string {
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(twelve[i]) * (i % 2 ? 3 : 1);
  return String((10 - (sum % 10)) % 10);
}
/** Shop-made codes: EAN-13 starting with 2, the range reserved for use inside a store. */
export const internalBarcode = (n: number) => {
  const body = `2${String(n).padStart(11, '0')}`;
  return body + eanCheckDigit(body);
};
export const isInternalBarcode = (code: string) => /^2\d{12}$/.test(code);
/** Scanners report the same 12-digit UPC with or without a leading zero. */
export const normalizeBarcode = (code: string) => {
  const c = code.trim();
  return /^\d{12}$/.test(c) ? `0${c}` : c;
};
export const barcodeSchema = z
  .string()
  .transform(normalizeBarcode)
  .pipe(z.string().regex(/^[A-Za-z0-9./+ -]{4,48}$/));

// ---- products ----
export const TERM_KINDS = ['category', 'brand', 'size', 'color'] as const;
export type TermKind = (typeof TERM_KINDS)[number];
export interface Term {
  id: string;
  kind: TermKind;
  name: string;
  parentId: string | null;
}
export const GENDERS = ['', 'men', 'women', 'unisex', 'boys', 'girls', 'kids'] as const;
const label = (max: number) => z.string().trim().max(max).transform((s) => s.replace(/\s+/g, ' '));

export const GST_RATES = [0, 5, 12, 18] as const;
export const productSchema = z
  .object({
    name: label(120).pipe(z.string().min(1)),
    category: label(60),
    subcategory: label(60),
    brand: label(60),
    gender: z.enum(GENDERS),
    fabric: label(60),
    design: label(60),
    season: label(60),
    unit: label(20).pipe(z.string().min(1)),
    hsn: z.string().trim().regex(/^(\d{4}|\d{6}|\d{8})?$/),
    /** Percent as told by the shop's accountant. Billing with dated rates comes later (F22). */
    gstRate: z.number().refine((n) => (GST_RATES as readonly number[]).includes(n), 'Use one of the GST rates').nullable().default(null),
    /** Warn when a size has fewer pieces than this. */
    lowStock: z.number().int().min(1).max(100_000).nullable().default(null),
  })
  .refine((p) => p.category !== '' || p.subcategory === '', { path: ['category'], message: 'Choose a category for the subcategory' });
export type ProductInput = z.infer<typeof productSchema>;

const paise = z.number().int().min(0).max(MAX_PAISE);
const priceFields = {
  mrpPaise: paise.min(1),
  pricePaise: paise.min(1),
  floorPaise: paise.nullable(),
  /** Expected purchase cost. Real cost comes from receipts (M03). Left out = unchanged. */
  costPaise: paise.nullable().optional(),
};
const priceRules = (p: { mrpPaise: number; pricePaise: number; floorPaise: number | null }, ctx: z.RefinementCtx) => {
  if (p.pricePaise > p.mrpPaise) ctx.addIssue({ code: 'custom', path: ['pricePaise'], message: 'Selling price cannot be above MRP' });
  if (p.floorPaise !== null && p.floorPaise > p.pricePaise) {
    ctx.addIssue({ code: 'custom', path: ['floorPaise'], message: 'Lowest price cannot be above the selling price' });
  }
};
export const priceSchema = z.object({ ...priceFields, reason: label(200) }).superRefine(priceRules);
export type PriceInput = z.infer<typeof priceSchema>;

const skuSchema = z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9._/-]{0,39}$/);
export const variantSchema = z
  .object({
    size: label(30).transform(tidySize).refine(isGarmentSize, SIZE_RULE),
    color: label(30),
    /** Empty: the server makes one. */
    sku: z.union([z.literal(''), skuSchema]),
    /** Optional manufacturer barcode; a shop barcode is always made as well. */
    barcode: z.union([z.literal(''), barcodeSchema]),
    ...priceFields,
  })
  .superRefine(priceRules);
export type VariantInput = z.infer<typeof variantSchema>;
export const MAX_VARIANTS = 300;

export const createProductSchema = z.object({
  requestId: z.string().min(8).max(64),
  product: productSchema,
  variants: z.array(variantSchema).min(1).max(MAX_VARIANTS),
});
export const updateProductSchema = z.object({ version: z.number().int(), product: productSchema, active: z.boolean() });
export const addVariantsSchema = z.object({ variants: z.array(variantSchema).min(1).max(MAX_VARIANTS) });
export const updateVariantSchema = z.object({ version: z.number().int(), sku: skuSchema, active: z.boolean() });
export const updatePriceSchema = z.object({ version: z.number().int(), price: priceSchema });
export const addBarcodeSchema = z.object({ code: barcodeSchema });
export const renameTermSchema = z.object({ name: label(60).pipe(z.string().min(1)) });
/** About 100 KB of picture; the app shrinks photos before sending. */
export const photoSchema = z.object({
  photo: z.string().max(140_000).regex(/^(data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2})?$/),
});
export const productQuerySchema = z.object({
  q: z.string().trim().max(80).default(''),
  category: z.string().max(64).default(''),
  status: z.enum(['active', 'archived']).default('active'),
  page: z.coerce.number().int().min(0).max(100_000).default(0),
});
/** The gallery shows every product with a photo, also when it is sold out or archived. */
export const galleryQuerySchema = productQuerySchema.omit({ status: true }).extend({ stock: z.enum(['all', 'out', 'in']).default('all') });
export const PAGE_SIZE = 50;

export interface Barcode {
  code: string;
  kind: 'internal' | 'manufacturer';
}
/** Fields marked optional are left out for people who may not see them. */
export interface Variant {
  id: string;
  size: string;
  color: string;
  sku: string;
  mrpPaise: number;
  pricePaise: number;
  floorPaise?: number | null;
  costPaise?: number | null;
  active: boolean;
  version: number;
  barcodes: Barcode[];
}
export interface Product extends ProductInput {
  id: string;
  active: boolean;
  version: number;
  hasPhoto: boolean;
  variants: Variant[];
}
export interface ProductSummary {
  id: string;
  name: string;
  category: string;
  brand: string;
  active: boolean;
  variantCount: number;
  /** Sizes for sale, smallest first: "M, L, XL". */
  sizes: string;
  stock: number;
  minPricePaise: number;
  maxPricePaise: number;
  /** First SKU of the product; the others are on its page. */
  sku: string;
  /** Changes when the photo changes; empty without a photo. */
  photoVersion: string;
}
/** One line of the product table: a size and colour with the facts of its product. */
export interface VariantListItem extends Variant, Omit<ProductInput, 'name' | 'unit'> {
  productId: string;
  product: string;
  productActive: boolean;
  photoVersion: string;
  stock: number;
  /** costPaise is the last purchase price, or the expected cost before the first purchase; this is always the expected one. */
  expectedCostPaise?: number | null;
}
export interface VariantPage {
  items: VariantListItem[];
  total: number;
  products: number;
}
export interface StockMovement {
  bucket: import('./purchase').StockBucket;
  id: number;
  at: string;
  kind: string;
  quantity: number;
}
export const dealerPinSchema = z.object({ pin: z.string().regex(/^\d{4}$/) });
/** Shown only to an administrator who has just typed the dealer PIN. */
export interface VariantDealer {
  receipt: string;
  name: string;
  phone: string;
  invoiceNumber: string;
  invoiceDate: string;
  quantity: number;
}
/** Every receipt of a product, newest first; one line per size and colour. Administrators only, after the PIN. */
export interface ProductSource extends VariantDealer {
  variantId: string;
  supplierId: string;
  supplierActive: boolean;
  company: string;
  address: string;
  size: string;
  color: string;
  receivedAt: string;
  /** Rate on the supplier invoice, or the estimate while that invoice is awaited. */
  unitCostPaise?: number;
  awaitingInvoice: boolean;
}
export interface VariantStock {
  variantId: string;
  stock: number;
  sold: number;
  lastReceived: string | null;
  lastSold: string | null;
}
export interface ProductPage {
  items: ProductSummary[];
  total: number;
}
/** What a scan shows to anyone who may bill or see stock: no cost, no lowest price, no dealer. */
export interface ScanResult {
  stock: number;
  code: string;
  variantId: string;
  productId: string;
  product: string;
  brand: string;
  size: string;
  color: string;
  sku: string;
  mrpPaise: number;
  pricePaise: number;
  active: boolean;
}
export interface PriceChange {
  at: string;
  actor: string;
  mrpPaise: number;
  pricePaise: number;
  floorPaise: number | null;
  costPaise?: number | null;
  reason: string;
}

// ---- CSV import ----
export const IMPORT_COLUMNS = [
  'product', 'category', 'subcategory', 'brand', 'gender', 'fabric', 'design', 'season', 'unit', 'hsn',
  'size', 'color', 'sku', 'barcode', 'mrp', 'price', 'lowest_price', 'cost', 'gst', 'low_stock',
] as const;
export const MAX_IMPORT_ROWS = 5000;
export const importSchema = z.object({ csv: z.string().min(1).max(2_000_000) });
export const importCommitSchema = importSchema.extend({ requestId: z.string().min(8).max(64) });
export interface ImportPreview {
  rows: number;
  newProducts: number;
  newVariants: number;
  /** Already in the shop: left exactly as they are. */
  skipped: number;
  errors: { line: number; message: string }[];
}
/** RFC 4180, with comma or semicolon (some Excel locales) taken from the header line. */
export function parseCsv(text: string): { line: number; cells: string[] }[] {
  const src = text.replace(/^\uFEFF/, '');
  const header = src.slice(0, (src + '\n').indexOf('\n'));
  const sep = !header.includes(',') && header.includes(';') ? ';' : ',';
  const rows: { line: number; cells: string[] }[] = [];
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  let line = 1;
  let start = 1;
  const endRow = () => {
    cells.push(cell);
    if (cells.some((c) => c.trim() !== '')) rows.push({ line: start, cells });
    cells = [];
    cell = '';
  };
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === '\n') line++;
    if (quoted) {
      if (c !== '"') cell += c;
      else if (src[i + 1] === '"') cell += src[++i];
      else quoted = false;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === sep) {
      cells.push(cell);
      cell = '';
    } else if (c === '\n') {
      endRow();
      start = line;
    } else if (c !== '\r') cell += c;
  }
  if (quoted) throw new Error(`Line ${start}: a quote is not closed`);
  endRow();
  return rows;
}
