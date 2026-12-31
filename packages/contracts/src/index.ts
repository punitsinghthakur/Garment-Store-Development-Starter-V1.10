import { z } from 'zod';

export const API_PREFIX = '/api/v1';
export const DEFAULT_LAN_PORT = 47615;
export const MDNS_TYPE = 'garmentstore';

export const createSampleSchema = z.object({
  requestId: z.string().min(8).max(64),
  name: z.string().trim().min(1).max(80),
  quantity: z.number().int().min(0).max(1_000_000),
});
export type CreateSample = z.infer<typeof createSampleSchema>;

export interface SampleRecord {
  id: string;
  code: string;
  name: string;
  quantity: number;
  source: string;
  createdAt: string;
}

export const PRINT_STATES = ['queued', 'printing', 'accepted', 'failed', 'unknown'] as const;
export type PrintState = (typeof PRINT_STATES)[number];
export const createPrintJobSchema = z.object({
  requestId: z.string().min(8).max(64),
  sampleId: z.string().min(1).max(64),
  printer: z.string().min(1).max(200),
});
/** `unknown` may already be on paper, so the user must knowingly accept a possible duplicate. */
export const retryPrintSchema = z.object({ confirmDuplicate: z.boolean().default(false) });
export interface PrintJob {
  id: string;
  sampleId: string|null;
  saleId: string|null;
  paper: import('./sale').SalePrint['paper']|null;
  printer: string;
  status: PrintState;
  attempts: number;
  error: string | null;
  createdAt: string;
}
export type PrintDispatch = {
  jobId: string;
  attempt: number;
  printer: string;
} & ({sample:SampleRecord}|{receipt:import('./sale').SaleReceipt;paper:import('./sale').SalePrint['paper'];copy:boolean});

export const lanSchema = z.object({ enabled: z.boolean() });

export const pairingRequestSchema = z.object({
  nonce: z.string().min(8).max(64),
  deviceName: z.string().trim().min(1).max(60),
});
export const pairingRedeemSchema = z.object({
  requestId: z.string().min(1).max(64),
  secret: z.string().min(16).max(128),
});

/** Contents of the pairing QR: identity and a one-use nonce, never a credential. */
export const pairingQrSchema = z.object({
  v: z.literal(1),
  serverId: z.string(),
  hosts: z.array(z.string()).min(1),
  port: z.number().int(),
  nonce: z.string(),
  expiresAt: z.string(),
  fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
});
export type PairingQr = z.infer<typeof pairingQrSchema>;

export interface LanStatus {
  enabled: boolean;
  hosts: string[];
  port: number;
  fingerprint: string;
  error: string | null;
}
export interface Status {
  serverId: string;
  bootId: string;
  revision: number;
  schemaVersion: number;
  /** Local paths are sent to the desktop only. */
  dataDir?: string;
}
export interface DeviceInfo {
  id: string;
  name: string;
  createdAt: string;
  lastSeenAt: string | null;
  revokedAt: string | null;
}
export interface BackupInfo {
  name: string;
  createdAt: string;
  reason: string;
  schemaVersion: number;
  sha256: string;
  sampleCount: number;
}

/** Short form that a person compares by eye during manual (non-QR) pairing: 80 bits. */
export const shortFingerprint = (hex: string) =>
  (hex.slice(0, 20).match(/.{4}/g) ?? []).join('-').toUpperCase();

export * from './access';
export * from './catalog';
export * from './garments';
export * from './purchase';
export * from './sale';
export * from './customer';
