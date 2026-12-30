import { z } from 'zod';
import { MAX_PAISE } from './catalog';

export const STOCK_PAGE_SIZE = 50;
export const MAX_RECEIPT_TOTAL = 1_000_000_000_000; // paise, safely within integer precision
export const stockQuerySchema = z.object({
  q: z.string().trim().max(120).default(''),
  page: z.coerce.number().int().min(0).max(100_000).default(0),
});
export interface StockItem {
  variantId: string; productName: string; sku: string; size: string; color: string;
  available: number; receivable: boolean;
}
export interface StockPage { items: StockItem[]; total: number }
export const purchaseLineSchema = z.object({
  variantId: z.string().min(1).max(64),
  quantity: z.number().int().min(1).max(100_000),
  unitCostPaise: z.number().int().min(1).max(MAX_PAISE),
});
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(s => {
  const d = new Date(s + 'T00:00:00Z');
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === s && s >= '1900-01-01';
}, 'Enter a valid invoice date');
const purchaseFields = z.object({
  requestId: z.string().min(8).max(64),
  supplierId: z.string().min(1).max(64),
});
function checkLines(p: { lines: z.infer<typeof purchaseLineSchema>[] }, ctx: z.RefinementCtx) {
  if (new Set(p.lines.map(l => l.variantId)).size !== p.lines.length)
    ctx.addIssue({ code: 'custom', path: ['lines'], message: 'Combine quantities for identical variants' });
  if (p.lines.reduce((sum, l) => sum + l.quantity * l.unitCostPaise, 0) > MAX_RECEIPT_TOTAL)
    ctx.addIssue({ code: 'custom', path: ['lines'], message: 'Purchase total exceeds supported limit' });
}
export const confirmPurchaseSchema = purchaseFields.extend({
  invoiceNumber: z.string().trim().min(1).max(80),
  invoiceDate: date,
  lines: z.array(purchaseLineSchema).min(1).max(100),
  orderId: z.string().uuid().optional(),
}).superRefine(checkLines);
// Keep receipt field order stable for hashes recorded before migration 10.
export const orderSchema = purchaseFields.extend({ dueDate: date, lines: z.array(purchaseLineSchema).min(1).max(100) }).superRefine(checkLines);
export type NewOrder = z.infer<typeof orderSchema>;
export const orderActionSchema = z.object({ state: z.enum(['sent','confirmed','cancelled']) });
export type OrderAction = z.infer<typeof orderActionSchema>['state'];
export interface PurchaseOrder {
  id: string; number: number; supplierId: string; supplierName: string; dueDate: string;
  state: OrderAction | 'draft' | 'partial' | 'full';
  lines: (Pick<PurchaseLine,'variantId'|'productName'|'sku'|'size'|'color'|'quantity'|'unitCostPaise'> & { received: number })[];
}
export interface OrderPage { items: PurchaseOrder[]; total: number }
export type ConfirmPurchase = z.infer<typeof confirmPurchaseSchema>;
export interface PurchaseLine {
  id: string; variantId: string; productName: string; sku: string; size: string; color: string;
  quantity: number; unitCostPaise: number; totalPaise: number; batchId: string;
}
export interface PurchaseSummary {
  orderNumber?: number | null;
  id: string; supplierId: string; supplierName: string; invoiceNumber: string;
  invoiceDate: string; receivedAt: string; totalPaise: number; quantity: number;
}
export interface PurchaseReceipt extends PurchaseSummary { lines: PurchaseLine[] }
export interface PurchasePage { items: PurchaseSummary[]; total: number }
