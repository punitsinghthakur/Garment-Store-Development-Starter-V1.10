# ADR 0003: Products, variants, prices and barcodes (M02)

Date: 2026-12-29 · Status: proposed, for review at the M02 gate · Features: F03 F04 F05 F11

1. **The sellable thing is the variant** (product + size + colour). The database refuses the same combination twice,
   ignoring letter case. Each variant has its own SKU, prices, barcodes and, from M03, stock.
2. **One table, `catalog_terms`, holds categories, subcategories, brands, sizes and colours.** Typing a new name adds it;
   correcting a name changes it on every product.
3. **Money is whole paise.** Selling price cannot exceed MRP; the lowest price cannot exceed the selling price.
4. **Every default price change is kept** in the append-only `price_history` with who, when and why. A different rate on
   one bill belongs to billing (M05) and never changes the default.
5. **Shop barcodes are EAN-13 numbers starting with 2**, the range reserved for in-store use. They hold a running number
   only: no price, cost or dealer. Company barcodes are mapped beside them; one code belongs to one variant.
   The shop's own code cannot be removed, because printed labels may carry it.
6. **Nothing is deleted.** Products and variants are archived. An archived item still scans, marked not for sale.
7. **Cost and lowest price are left out of the server's answer** unless the role may see them. Scan results never have them.
   The cost here is only an expected figure; real cost comes from purchases (M03).
8. **Two new permissions**, `catalog.manage` and `price.manage`: owner, admin and manager by default, editable by the owner.
9. **Photos are shrunk on the device to about 100 KB and stored in the database**, so a backup is always complete.
10. **CSV import is all or nothing**, up to 5,000 rows, desktop only. It adds products and variants and leaves existing
    ones unchanged. Repeating the same confirmed import does nothing.

## Deferred, not dropped
Stock per variant and opening stock (M03), tax rate link (M03), rate per bill line (M05), label printing and piece or
batch codes (M06), wholesale, seasonal and bulk price lists (M13). React Router and React Hook Form are still not needed.
