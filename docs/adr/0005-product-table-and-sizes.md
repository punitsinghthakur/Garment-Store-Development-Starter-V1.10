# ADR 0005: garment sizes, categories and the product table

Date: 2026-12-30. Requested by the owner. Features F03, F04, F05, F06, F09, F10, F27 (parts).

1. **Sizes.** S, M, L, XL, XXL, XXXL are one-tap buttons. Waist sizes (28–42) are offered for jeans and trousers, ages for kids wear, Free Size for sarees and similar. A shop may still type its own size (F04). Plain numbers below 16 are refused in the form, the API, CSV import and name correction, because 1, 2, 3, 4 are serial numbers, not sizes.
2. **One spelling.** `2XL`, `xl` and `Medium` are stored as XXL, XL and M. Migration 8 does the same for old data and skips a name whose proper form already exists, so it never merges variants. Existing sizes such as `1` stay as they are.
3. **Order.** Sizes sort letters, numbers, ages, then the shop's own names, in every list.
4. **Categories.** A built-in list of garment categories with types, in Hindi and English, is only a suggestion; the shop's own names come first. Categories are filter buttons above the list.
5. **Product table.** One line per variant: SKU/barcode, photo and name, category, brand, size, colour, purchase price, sale price (MRP), stock, status, actions. Fabric, HSN, GST %, low stock limit and dealer open under the line. A product stays the parent of its variants.
6. **Purchase price** is the last receipt's unit cost, or the expected cost before the first receipt. Only people with `cost.view` receive it.
7. **Dealer.** Shown only to owner or admin with `purchases.manage`, after typing the 4-digit PIN each time. Five wrong PINs lock it for five minutes. It hides when closed, when the window is hidden, or after one minute, and each reveal is in the activity log. The full barcode trace and unlock grants of roadmap §6 remain M06.
8. **GST %** (0, 5, 12, 18) is recorded only. No bill or posting uses it. Dated rates and tax components remain F22 and need an accountant.
9. **Low stock** is one limit per product, applied to each size and colour. Alerts, critical level, target and reminders remain M04 (F10).
10. **No Delete.** Products and variants with price or stock history are archived instead (AGENTS.md). **Print barcode** is not shown until labels are built in M06.
