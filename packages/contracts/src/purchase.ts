import { z } from 'zod';
import { MAX_PAISE } from './catalog';

export const STOCK_PAGE_SIZE = 50;
export const MAX_RECEIPT_TOTAL = 1_000_000_000_000; // paise, safely within integer precision
export const stockQuerySchema = z.object({
  q: z.string().trim().max(120).default(''),
  page: z.coerce.number().int().min(0).max(100_000).default(0),
});
export const stockBuckets=['available','reserved','quarantine','damaged'] as const;
export type StockBucket=typeof stockBuckets[number];
export const transferSchema=z.object({
  requestId:z.string().uuid(), revision:z.number().int().nonnegative(),
  from:z.enum(stockBuckets),to:z.enum(stockBuckets),quantity:z.number().int().positive().max(1_000_000_000),
  reason:z.string().trim().min(1).max(240), inspected:z.boolean().default(false),
}).strict().refine(v=>v.from!==v.to && (v.from==='available'||v.from==='reserved'||(v.to!=='available'&&v.to!=='reserved')||v.inspected));
export type TransferInput=z.infer<typeof transferSchema>;
export const inventoryQuerySchema = stockQuerySchema.extend({ idleDays:z.coerce.number().int().min(1).max(3650).optional(), attention: z.literal('1').optional() });
const limit = z.number().int().min(0).max(100_000);
export const stockRuleSchema = z.object({
  version: z.number().int().nonnegative(),
  limits: z.object({ minimum: limit.min(1), critical: limit, target: limit })
    .strict().refine(r => r.critical < r.minimum && r.minimum <= r.target).nullable(),
}).strict();
export type StockRule = z.infer<typeof stockRuleSchema>;
export const bulkRulesSchema=z.object({
  variants:z.array(z.object({id:z.string().uuid(),version:z.number().int().nonnegative()}).strict()).min(1).max(STOCK_PAGE_SIZE)
    .refine(rows=>new Set(rows.map(r=>r.id)).size===rows.length),
  limits:stockRuleSchema.shape.limits.unwrap(),
}).strict();
export const reminderTimeSchema=z.object({
  time:z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), version:z.number().int().nonnegative(),
}).strict();
export const snoozeSchema=z.object({paused:z.boolean(),version:z.number().int().nonnegative()}).strict();
export interface ReorderSuggestion {available:number; incoming:number; target:number; suggested:number}
export const physicalCountSchema=z.object({
  requestId:z.string().uuid(), expected:z.number().int().min(0).max(1_000_000_000),
  revision:z.string().min(1).max(96), counted:z.number().int().min(0).max(1_000_000_000),
  reason:z.string().trim().max(240), unitCostPaise:z.number().int().positive().max(MAX_PAISE).optional(),
}).strict().refine(v=>v.expected===v.counted||!!v.reason);
export type PhysicalCount=z.infer<typeof physicalCountSchema>;
export interface CountSummary {
  onsite:number;
  available:number; movements:number; batches:number; revision:string; pending:boolean;
  history:{at:string;expected:number;counted:number;reason:string}[];
}
export interface StockItem {
  reserved:number;quarantine:number;damaged:number;onsite:number;movementRevision:number;lastMovement:string|null;
  categoryId:string|null;categoryName:string|null;categoryVersion:number;
  categoryMinimum:number|null;categoryCritical:number|null;categoryTarget:number|null;
  ruleSource:'variant'|'product'|'category'|'unset';
  ruleVersion: number; minimum: number | null; critical: number | null; target: number | null;
  level: 'out' | 'critical' | 'low' | 'normal' | 'unset';
  variantId: string; productName: string; sku: string; size: string; color: string;
  available: number; receivable: boolean;
}
export const alertQuerySchema = stockQuerySchema.pick({page:true}).extend({ closed: z.literal('1').optional() });
export interface StockAlert {
  snoozeUntil:string|null; snoozeVersion:number;
  id:number; productName:string; sku:string; size:string; color:string;
  openedAt:string; closedAt:string|null; quantity:number; minimum:number;
  level:'out'|'critical'|'low'|'closed';
}
export interface StockAlerts {
  time:string; scheduleVersion:number; active:number; closed:number; reminders:number; day:string; timezone:string; items:StockAlert[];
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
const amount = z.number().int().min(0).max(MAX_RECEIPT_TOTAL);
export const INVOICE_PHOTO_PREFIX = 'data:image/jpeg;base64,';
export const INVOICE_PHOTO_LIMIT = 1_500_000;
export interface InvoicePhoto { photo:string }
const invoicePhoto = z.string().max(INVOICE_PHOTO_LIMIT).startsWith(INVOICE_PHOTO_PREFIX);
const invoiceLine = purchaseLineSchema.extend({
  quantity: purchaseLineSchema.shape.quantity.or(z.literal(0)),
  unitCostPaise: purchaseLineSchema.shape.unitCostPaise.or(z.literal(0)),
  rejection: z.object({
    quantity:z.number().int().min(1).max(100_000),
    reason:z.string().trim().min(1).max(240),
  }).strict().optional(),
  bonus: z.number().int().min(0).max(100_000).optional(),
  discount: amount.optional(), freight: amount.optional(),
  cgst: amount.optional(), sgst: amount.optional(), igst: amount.optional(),
}).strict();
export type InvoiceLine = z.infer<typeof invoiceLine>;
export function invoiceLineTotal(l: InvoiceLine) {
  return l.quantity*l.unitCostPaise - (l.discount ?? 0) + (l.freight ?? 0)
    + (l.cgst ?? 0) + (l.sgst ?? 0) + (l.igst ?? 0);
}
export const paymentSchema = z.object({
  amountPaise: amount.min(1), mode: z.enum(['cash','bank','upi']),
  reference: z.string().trim().max(100),
}).refine(p => p.mode === 'cash' || p.reference.length > 0, 'Enter the bank or UPI reference');
export const payInvoiceSchema = z.object({requestId:z.string().min(8).max(64), payment:paymentSchema});
export type PayInvoice = z.infer<typeof payInvoiceSchema>;
export interface DealerLedger {
  balancePaise: number; total: number;
  items: {id:number; at:string; invoiceNumber:string; debit:number; credit:number;
    balance:number; mode:PayInvoice['payment']['mode'] | null; reference:string | null}[];
}
// Preserve the key order of pre-migration requests for idempotent retries.
export const confirmPurchaseSchema = purchaseFields.extend({
  invoiceNumber: z.string().trim().min(1).max(80),
  invoiceDate: date,
  lines: z.array(invoiceLine).min(1).max(100),
  payment: paymentSchema.optional(),
  orderId: z.string().uuid().optional(),
  invoicePhoto: invoicePhoto.optional(),
  invoiceLater: z.literal(true).optional(),
}).strict().superRefine((p,ctx)=>{
  checkLines(p,ctx);
  if (p.invoiceLater && (p.payment || p.invoicePhoto || !p.lines.some(l=>l.quantity>0)
      || p.lines.some(l=>l.discount || l.freight || l.cgst || l.sgst || l.igst)))
    ctx.addIssue({code:'custom',message:'Only enter estimated rates until invoiced'});
  const total = p.lines.reduce((n,l)=>n+invoiceLineTotal(l),0);
  if (p.lines.some(l=>l.quantity === 0
      ? !l.rejection || l.unitCostPaise!==0 || !!(l.bonus || l.discount || l.freight || l.cgst || l.sgst || l.igst)
      : l.unitCostPaise===0 || (l.discount ?? 0)>l.quantity*l.unitCostPaise || invoiceLineTotal(l)<=0)
      || total>MAX_RECEIPT_TOTAL || (p.payment?.amountPaise ?? 0)>total)
    ctx.addIssue({code:'custom',message:'Invalid discount, invoice total or payment'});
  if (p.lines.some(l=>l.igst) && p.lines.some(l=>l.cgst || l.sgst))
    ctx.addIssue({code:'custom',message:'Use either IGST or CGST and SGST'});
});
export const linkInvoiceSchema = confirmPurchaseSchema.refine(p=>!p.invoiceLater && !p.orderId
  && p.lines.every(l=>l.quantity>0 && !l.rejection),'Invoice must match the received items');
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
export interface PurchaseLine extends InvoiceLine {
  hsn: string;
  id: string; variantId: string; productName: string; sku: string; size: string; color: string;
  quantity: number; unitCostPaise: number; totalPaise: number; batchId: string | null;
}
export interface PurchaseSummary {
  awaitingInvoice: 0 | 1;
  deliveryRef: string | null;
  deliveryDate: string | null;
  estimatePaise: number | null;
  rejectedQuantity: number;
  paidPaise: number;
  orderNumber?: number | null;
  id: string; supplierId: string; supplierName: string; invoiceNumber: string;
  invoiceDate: string; receivedAt: string; totalPaise: number; quantity: number;
}
export interface PurchaseReceipt extends PurchaseSummary { hasInvoicePhoto:boolean; lines: PurchaseLine[] }
export interface PurchasePage { items: PurchaseSummary[]; total: number }
