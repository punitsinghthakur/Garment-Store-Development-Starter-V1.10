import { z } from 'zod';
import { MAX_PAISE } from './catalog';
import { MAX_RECEIPT_TOTAL } from './purchase';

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
