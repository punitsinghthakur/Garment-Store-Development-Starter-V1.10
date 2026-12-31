import { z } from 'zod';
import { MAX_RECEIPT_TOTAL } from './purchase';

const text=(max:number)=>z.string().trim().max(max);
export const customerProfileSchema=z.object({
  name:text(100).min(1),phone:text(20).regex(/^[0-9+ -]*$/),address:text(300),note:text(300),
  /** 0 means this customer gets no credit. Changing it needs accounts.manage. */
  creditLimitPaise:z.number().int().min(0).max(MAX_RECEIPT_TOTAL)
}).strict();
export const createCustomerSchema=z.object({requestId:z.string().uuid(),profile:customerProfileSchema}).strict();
export const updateCustomerSchema=z.object({version:z.number().int().min(1),profile:customerProfileSchema,active:z.boolean()}).strict();
export const customerQuery=z.object({
  q:text(100).default(''),status:z.enum(['active','due','archived']).default('active'),
  page:z.coerce.number().int().min(0).max(100000).default(0)
});
export const COLLECT_MODES=['cash','upi','card','bank'] as const;
export const collectSchema=z.object({
  requestId:z.string().uuid(),amountPaise:z.number().int().min(1).max(MAX_RECEIPT_TOTAL),
  mode:z.enum(COLLECT_MODES),reference:text(80).default('')
}).strict();
export type CollectPayment=z.infer<typeof collectSchema>;
export const CUSTOMER_PAGE_SIZE=30;
export type CustomerProfile=z.infer<typeof customerProfileSchema>;
export interface Customer extends CustomerProfile {
  id:string;active:boolean;version:number;
  /** Derived from the journal. */
  balancePaise:number;
  overdue:boolean;
}
export interface CustomerPage {items:Customer[];total:number}
export interface CustomerDetails {
  customer:Customer;
  /** Bills with credit left, oldest first: the order in which a payment settles them. */
  openBills:{id:string;invoiceNumber:string;at:string;dueDate:string|null;creditPaise:number;balancePaise:number;overdue:boolean}[];
  /** Newest first. */
  statement:{id:number;at:string;kind:'sale'|'payment';reference:string;debitPaise:number;creditPaise:number;balancePaise:number}[];
  statementTotal:number;
}
