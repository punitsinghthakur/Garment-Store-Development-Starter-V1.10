import { z } from 'zod';

export const ROLES = ['owner', 'admin', 'manager', 'cashier', 'accountant', 'staff'] as const;
export type Role = (typeof ROLES)[number];
/** Dealer trace and PIN are for these roles only and cannot be granted to others. */
export const isAdministrator = (role: Role) => role === 'owner' || role === 'admin';

/** Default grants are seeded by migrations 3 and 4; a new permission needs a migration too. */
export const PERMISSIONS = [
  'store.manage',
  'users.manage',
  'audit.view',
  'devices.manage',
  'backup.manage',
  'catalog.manage',
  'price.manage',
  'sales.bill',
  'stock.view',
  'stock.manage',
  'purchases.manage',
  'cost.view',
  'reports.view',
  'accounts.manage',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const PROFIT_SURFACES = ['dashboard', 'reports', 'product', 'notifications'] as const;
export type ProfitSurface = (typeof PROFIT_SURFACES)[number];
const surfaces = z.object({
  dashboard: z.boolean(),
  reports: z.boolean(),
  product: z.boolean(),
  notifications: z.boolean(),
});
/** `enabled` is the master switch: while it is off nobody sees profit, the owner included. */
export const profitSettingsSchema = z.object({
  enabled: z.boolean(),
  surfaces,
  /** Roles besides owner and admin that may see it. */
  roles: z.array(z.enum(['manager', 'cashier', 'accountant', 'staff'])),
});
export type ProfitSettings = z.infer<typeof profitSettingsSchema>;

const GST_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
export function isGstin(value: string): boolean {
  if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(value)) return false;
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const product = GST_CHARS.indexOf(value[i]) * (i % 2 ? 2 : 1);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return GST_CHARS[(36 - (sum % 36)) % 36] === value[14];
}

const text = (max: number) => z.string().trim().max(max);
export const BUSINESS_TYPES = ['retail', 'wholesale', 'both'] as const;
export const storeProfileSchema = z
  .object({
    name: text(80).min(1),
    address: text(300),
    phone: text(20).regex(/^[0-9+ -]*$/),
    email: z.union([z.literal(''), z.email().max(120)]),
    gstRegistered: z.boolean(),
    gstin: text(15).toUpperCase(),
    businessType: z.enum(BUSINESS_TYPES),
    fyStartMonth: z.number().int().min(1).max(12),
    language: z.enum(['hi', 'en']),
    invoicePrefix: text(6).toUpperCase().regex(/^[A-Z0-9-]*$/),
    receiptPrinter: text(200),
    logo: z
      .string()
      .max(400_000)
      .regex(/^(data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2})?$/),
  })
  .refine((s) => (s.gstRegistered ? isGstin(s.gstin) : s.gstin === ''), {
    path: ['gstin'],
    message: 'Enter a valid GSTIN, or turn GST registration off',
  });
export type StoreProfileInput = z.infer<typeof storeProfileSchema>;
export interface StoreProfile extends StoreProfileInput {
  currency: 'INR';
  timezone: string;
  version: number;
}
export const updateStoreSchema = z.object({ version: z.number().int(), profile: storeProfileSchema });

export const usernameSchema = z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{3,30}$/);
export const passwordSchema = z.string().min(8).max(200);
export const pinSchema = z.string().regex(/^\d{4}$/);
const displayName = text(60).min(1);

export const setupSchema = z.object({
  store: storeProfileSchema,
  owner: z.object({ username: usernameSchema, displayName, password: passwordSchema, pin: pinSchema }),
});
export const loginSchema = z.object({ username: usernameSchema, password: z.string().min(1).max(200) });
/** 20 symbols in groups of 4 (100 bits). Typed codes may have spaces, dashes or small letters. */
export const recoveryCodeSchema = z
  .string()
  .max(60)
  .transform((s) => s.toUpperCase().replace(/[^A-Z0-9]/g, ''))
  .pipe(z.string().length(20));
export const recoverSchema = z.object({
  username: usernameSchema,
  code: recoveryCodeSchema,
  newPassword: passwordSchema,
});
export const createUserSchema = z.object({
  username: usernameSchema,
  displayName,
  password: passwordSchema,
  role: z.enum(ROLES),
});
export const updateUserSchema = z.object({
  displayName: displayName.optional(),
  role: z.enum(ROLES).optional(),
  active: z.boolean().optional(),
});
export const resetPasswordSchema = z.object({ password: passwordSchema });
export const changePasswordSchema = z.object({ currentPassword: z.string().max(200), newPassword: passwordSchema });
export const setPinSchema = z.object({ currentPassword: z.string().max(200), pin: pinSchema });
export const reauthSchema = z.object({ currentPassword: z.string().max(200) });
export const rolePermissionsSchema = z.object({ permissions: z.array(z.enum(PERMISSIONS)) });

export interface UserInfo {
  id: string;
  username: string;
  displayName: string;
  role: Role;
  active: boolean;
  hasPin: boolean;
  hasRecoveryCode: boolean;
}
export interface SessionInfo {
  setupNeeded: boolean;
  user: UserInfo | null;
  permissions: Permission[];
  /** What this user may actually see now: master switch, surface and role combined. */
  profit: Record<ProfitSurface, boolean>;
}
export interface LoginResult {
  token: string;
  expiresAt: string;
}
/** The only time the code is ever sent; the server keeps just its hash. */
export interface RecoveryCodeResult {
  recoveryCode: string;
}
export interface AuditEntry {
  id: number;
  at: string;
  actor: string;
  action: string;
  detail: string | null;
}

/** For example 2026-27, or 2026 when the year starts in January. */
export function financialYear(date: { year: number; month: number }, startMonth: number): string {
  const first = date.month >= startMonth ? date.year : date.year - 1;
  return startMonth === 1 ? String(first) : `${first}-${String((first + 1) % 100).padStart(2, '0')}`;
}

/** Dealer master (F06). Financial balances are not part of this editable profile. */
export const supplierProfileSchema = z.object({
  name: text(100).min(1),
  company: text(120),
  contactPerson: text(80),
  phone: text(20).regex(/^[0-9+ -]*$/),
  whatsapp: text(20).regex(/^[0-9+ -]*$/),
  email: z.union([z.literal(''), z.email().max(120)]),
  address: text(350),
  gstRegistered: z.boolean(),
  gstin: text(15).toUpperCase(),
  pan: text(10).toUpperCase().regex(/^([A-Z]{5}[0-9]{4}[A-Z])?$/),
  paymentTermsDays: z.number().int().min(0).max(365),
  creditLimitPaise: z.number().int().min(0).max(1_000_000_000_000).nullable(),
}).refine((s) => s.gstRegistered ? isGstin(s.gstin) : s.gstin === '', { path: ['gstin'], message: 'Enter a valid GSTIN, or turn GST registration off' });
export type SupplierProfile = z.infer<typeof supplierProfileSchema>;
export interface Supplier extends SupplierProfile { id: string; active: boolean; version: number }
export interface SupplierPage { items: Supplier[]; total: number }
export const createSupplierSchema = z.object({ requestId: z.string().min(8).max(64), profile: supplierProfileSchema });
export const updateSupplierSchema = z.object({ version: z.number().int().min(1), profile: supplierProfileSchema, active: z.boolean() });
export const supplierQuerySchema = z.object({
  q: text(120).default(''),
  status: z.enum(['active', 'archived']).default('active'),
  page: z.coerce.number().int().min(0).max(100_000).default(0),
});
export const SUPPLIER_PAGE_SIZE = 50;
