import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { SUPPLIER_PAGE_SIZE, type Supplier, type SupplierPage, type SupplierProfile, type supplierQuerySchema, type createSupplierSchema, type updateSupplierSchema } from '@garment/contracts';
import type { z } from 'zod';
import type { Store } from './store';

interface SupplierRow extends Omit<Supplier, 'gstRegistered' | 'active'> { gstRegistered: number; active: number }
const SELECT = `SELECT id, name, company, contact_person AS contactPerson, phone, whatsapp, email, address,
  gst_registered AS gstRegistered, gstin, pan, payment_terms_days AS paymentTermsDays,
  credit_limit_paise AS creditLimitPaise, active, version FROM suppliers`;
const dto = (r: SupplierRow): Supplier => ({ ...r, active: !!r.active, gstRegistered: !!r.gstRegistered });
const values = (p: SupplierProfile) => [p.name, p.company, p.contactPerson, p.phone, p.whatsapp, p.email, p.address,
  Number(p.gstRegistered), p.gstin, p.pan, p.paymentTermsDays, p.creditLimitPaise];

/** Single-store installation. Only authorized admin callers reach this service. */
export class SupplierService {
  constructor(private readonly store: Store) {}
  private get db() { return this.store.db; }
  private storeId(userId: string): string {
    const result = this.db.prepare('SELECT store_id FROM users WHERE id = ? AND active = 1').pluck().get(userId);
    if (typeof result !== 'string') throw new ForbiddenException();
    return result;
  }
  get(id: string, userId: string): Supplier {
    const row = this.db.prepare(SELECT + ' WHERE id = ? AND store_id = ?').get(id, this.storeId(userId)) as SupplierRow | undefined;
    if (!row) throw new NotFoundException('Dealer not found');
    return dto(row);
  }
  search(q: z.infer<typeof supplierQuerySchema>, userId: string): SupplierPage {
    const store = this.storeId(userId);
    const where = ` WHERE store_id = ? AND active = ?
      AND (? = '' OR instr(lower(name), lower(?)) > 0 OR instr(lower(company), lower(?)) > 0
      OR instr(lower(contact_person), lower(?)) > 0 OR instr(phone, ?) > 0 OR instr(lower(gstin), lower(?)) > 0)`;
    const params = [store, q.status === 'active' ? 1 : 0, ...Array(6).fill(q.q)];
    const total = this.db.prepare('SELECT count(*) FROM suppliers' + where).pluck().get(...params) as number;
    const rows = this.db.prepare(SELECT + where + ' ORDER BY name COLLATE NOCASE, id LIMIT ? OFFSET ?')
      .all(...params, SUPPLIER_PAGE_SIZE, q.page * SUPPLIER_PAGE_SIZE) as SupplierRow[];
    return { total, items: rows.map(dto) };
  }
  create(input: z.infer<typeof createSupplierSchema>, userId: string, actor: string): Supplier {
    const store = this.storeId(userId);
    const old = this.db.prepare('SELECT id FROM suppliers WHERE store_id = ? AND request_id = ?').pluck().get(store, input.requestId) as string | undefined;
    if (old) {
      const saved = this.get(old, userId);
      // The first answer was lost and the form was corrected before saving again: say so, do not drop the correction.
      if ((Object.keys(input.profile) as (keyof SupplierProfile)[]).some((k) => saved[k] !== input.profile[k]))
        throw new ConflictException('This dealer was already saved with different details; open it from the list');
      return saved;
    }
    const id = randomUUID();
    const at = new Date().toISOString();
    this.db.transaction(() => {
      this.db.prepare(`INSERT INTO suppliers (id, store_id, request_id, name, company, contact_person, phone, whatsapp, email, address,
        gst_registered, gstin, pan, payment_terms_days, credit_limit_paise, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, store, input.requestId, ...values(input.profile), at, at);
      this.store.audit(actor, 'supplier.create', id);
    })();
    this.store.bump();
    return this.get(id, userId);
  }
  update(id: string, input: z.infer<typeof updateSupplierSchema>, userId: string, actor: string): Supplier {
    const current = this.get(id, userId);
    if (current.version !== input.version) throw new ConflictException('This was changed by someone else; open it again');
    const store = this.storeId(userId);
    this.db.transaction(() => {
      const result = this.db.prepare(`UPDATE suppliers SET name=?, company=?, contact_person=?, phone=?, whatsapp=?, email=?, address=?,
        gst_registered=?, gstin=?, pan=?, payment_terms_days=?, credit_limit_paise=?, active=?, version=version+1, updated_at=?
        WHERE id=? AND store_id=? AND version=?`)
        .run(...values(input.profile), Number(input.active), new Date().toISOString(), id, store, input.version);
      if (result.changes !== 1) throw new ConflictException('This was changed by someone else; open it again');
      this.store.audit(actor, current.active !== input.active ? (input.active ? 'supplier.restore' : 'supplier.archive') : 'supplier.update', id);
    })();
    this.store.bump();
    return this.get(id, userId);
  }
}
