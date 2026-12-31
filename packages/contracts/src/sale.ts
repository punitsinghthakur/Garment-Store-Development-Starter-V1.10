import { z } from 'zod';
import { MAX_PAISE } from './catalog';
import { MAX_RECEIPT_TOTAL } from './purchase';
import type { PrintJob } from './index';

export const saleQuery=z.object({
  q:z.string().trim().max(80).default(''),page:z.coerce.number().int().min(0).max(1000000).default(0)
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
  items:Pick<SaleReceipt,'id'|'invoiceNumber'|'at'|'totalPaise'>[];
  total:number;
}
export interface SaleDetails {receipt:SaleReceipt;job:PrintJob|null}

const amount=z.number().int().min(0).max(MAX_RECEIPT_TOTAL);
export const saleSchema=z.object({
  requestId:z.string().uuid(),
  lines:z.array(z.object({
    variantId:z.string().uuid(), quantity:z.number().int().min(1).max(1000),
    ratePaise:z.number().int().min(1).max(MAX_PAISE), discountPaise:amount.default(0)
  }).strict()).min(1).max(100),
  billDiscountPaise:amount.default(0),
  payments:z.array(z.object({mode:z.enum(['cash','upi','card']),amountPaise:amount.min(1)}).strict()).min(1).max(3)
}).strict().refine(s=>new Set(s.payments.map(p=>p.mode)).size===s.payments.length,'Duplicate payment method');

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
}
