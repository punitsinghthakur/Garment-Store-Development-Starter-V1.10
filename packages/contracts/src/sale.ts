import { z } from 'zod';
import { MAX_PAISE } from './catalog';
import { MAX_RECEIPT_TOTAL } from './purchase';
import type { VariantListItem } from './catalog';
import type { Customer } from './customer';
import type { PrintJob } from './index';

export const saleQuery=z.object({
  q:z.string().trim().max(80).default(''),page:z.coerce.number().int().min(0).max(1000000).default(0),
  customer:z.string().uuid().optional()
});
export const salePrintSchema=z.object({
  requestId:z.string().uuid(),printer:z.string().min(1).max(200),
  paper:z.enum(['A4','80mm','58mm']),previousId:z.string().uuid().nullable(),
  confirmDuplicate:z.boolean().default(false)
}).strict();
export type SalePrint=z.infer<typeof salePrintSchema>;
export const SALE_PAGE_SIZE=20;
export const PDF_PRINTER='Save as PDF file';
export interface SalePage {
  items:(Pick<SaleReceipt,'id'|'invoiceNumber'|'at'|'totalPaise'>&{customerName:string;creditPaise:number})[];
  total:number;
}
export interface SaleDetails {receipt:SaleReceipt;job:PrintJob|null}

const amount=z.number().int().min(0).max(MAX_RECEIPT_TOTAL);
const linesSchema=z.array(z.object({
    variantId:z.string().uuid(), quantity:z.number().int().min(1).max(1000),
    ratePaise:z.number().int().min(1).max(MAX_PAISE), discountPaise:amount.default(0)
  }).strict()).min(1).max(100);
const heldVersion=z.number().int().min(1);
export const saleSchema=z.object({
  requestId:z.string().uuid(),
  lines:linesSchema,
  /** The held bill this cart came from. */
  held:z.object({id:z.string().uuid(),version:heldVersion}).strict().optional(),
  billDiscountPaise:amount.default(0),
  payments:z.array(z.object({mode:z.enum(['cash','upi','card']),amountPaise:amount.min(1)}).strict()).max(3),
  customerId:z.string().uuid().optional(),
  /** The part of the total this customer pays later. Payments and credit together make the total. */
  creditPaise:amount.min(1).optional(),
  dueDate:z.iso.date().optional(),
  /** The seller accepts a price below the lowest price, or below cost as well. Ignored without the right to do so. */
  lowPrice:z.enum(['floor','cost']).optional()
}).strict().refine(s=>!s.creditPaise||s.customerId,'Credit needs a customer').refine(s=>!s.dueDate||s.creditPaise,'Due date is for credit')
  .refine(s=>s.creditPaise||s.payments.length,'Payment required')
  .refine(s=>new Set(s.payments.map(p=>p.mode)).size===s.payments.length,'Duplicate payment method');

/** Splits the bill discount over the lines in cart order, in proportion to their amounts. Every paise is given out exactly once. */
export function discountShares(amounts:number[],billDiscountPaise:number):number[] {
  const subtotal=amounts.reduce((a,b)=>a+b,0);
  let cumulative=0,allocated=0;
  return amounts.map(n=>{
    cumulative+=n;
    const until=Number(BigInt(cumulative)*BigInt(billDiscountPaise)/BigInt(subtotal)),share=until-allocated;
    allocated=until;
    return share;
  });
}
/** Why a confirmation was declined. The server adds ": SKU, SKU". `cost` is only told to administrators; others get `price`, which hides whether floor or cost was the limit. */
export const SALE_REFUSALS={mrp:'Above MRP',price:'Below the allowed price',cost:'Below cost',stock:'Not enough stock',pending:'Supplier invoice pending'} as const;

export const MAX_HELD_BILLS=50;
/** `requestId` is the cart's own ID; version 0 is a cart that was never held. */
export const holdSchema=z.object({
  requestId:z.string().uuid(),version:z.number().int().min(0),label:z.string().trim().max(60).default(''),
  lines:linesSchema,billDiscountPaise:amount.default(0),customerId:z.string().uuid().optional()
}).strict();
export const discardHeldSchema=z.object({version:heldVersion}).strict();
export type HoldSale=z.infer<typeof holdSchema>;
export interface HeldSummary {
  id:string;version:number;label:string;pieces:number;totalPaise:number;at:string;cashier:string;customerName:string;
}
export interface HeldBill {
  id:string;version:number;label:string;billDiscountPaise:number;customer:Customer|null;
  lines:(HoldSale['lines'][number]&{
    item:Pick<VariantListItem,'id'|'product'|'sku'|'size'|'color'|'pricePaise'|'mrpPaise'|'stock'>;
  })[];
}

export type ConfirmSale=z.infer<typeof saleSchema>;
export interface SaleReceipt {
  id:string;
  invoiceNumber:string;
  at:string;
  storeName:string;
  taxMode:'non-gst';
  lines:(ConfirmSale['lines'][number]&{
    sku:string; name:string; size:string; color:string; hsn:string;
    mrpPaise:number; suggestedPaise:number; billDiscountPaise:number; totalPaise:number;
  })[];
  billDiscountPaise:number;
  totalPaise:number;
  payments:ConfirmSale['payments'];
  customer?:{id:string;name:string;phone:string};
  creditPaise?:number;
  dueDate?:string;
}
