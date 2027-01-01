# Documentation and application changelog

## 2027-01-01 — v0.5.0-alpha.7 (branch build, unreleased)
- People who manage prices can sell below the lowest price directly from the bill. Below cost needs an owner or admin. Each such sale is audited. Roadmap V1.14.

## 2027-01-01 — v0.5.0-alpha.6 (branch build, unreleased)
- Billing warns people who manage prices when discounts take an item below its lowest price, before the bill is reviewed.
- A declined sale names the item and the reason. Lowest price and cost stay undisclosed to cashiers.
- The upgrade test accepts releases without a database change.

## 2026-12-31 — v0.5.0-alpha.5 (branch build, unreleased)
- F15 migration 24 adds an old balance per customer from the paper book. It is settled before bills and can be taken back with a reason until money is received against it.
- F35 can start a purchase order draft from a past bill in the gallery, with dealer, sizes, pieces and rate filled in.
- Width checks in the POS, customer and gallery Electron tests wait up to two seconds after a resize and name the cause of an overflow. CI 52977570384 for alpha.4 had failed on this check at 360 px.

## 2026-12-31 — v0.5.0-alpha.4 (branch build, unreleased)
- F15 migration 23 adds customers, credit limits, credit sales with a due date, collections and a statement. Credit is off for a customer until someone who manages accounts sets a limit.
- F35 adds a photo gallery that keeps sold-out and archived products. Dealer, invoice and rate stay behind the PIN.
- Bill history finds bills by customer. The phone menu slides sideways.
- Added customer and gallery Electron tests to CI. Roadmap V1.13.

## 2026-12-31 — v0.5.0-alpha.3 (branch build, unreleased)
- GitHub CI 52972425280 and Windows installer 52972425240 passed at 2a157d1.
- F13 migration 22 adds held bills: hold with an optional name, resume, hold again or discard. No stock is reserved. A held bill can become one sale only.
- The open bill returns after the app closes. An unanswered confirmation returns for a manual retry with its original request ID.
- Billing has Clear bill. Removing the last item also clears the discount and payment amounts.

## 2026-12-31 — v0.5.0-alpha.2 (branch build, unreleased)
- GitHub CI 52967915268 and Windows installer 52967915377 passed at 05fe2bd.
- F14 migration 21 adds bill history with invoice number search, and PDF or system printing of a saved bill in A4, 80mm and 58mm. Reprints need confirmation and are marked as a copy. Printing never repeats the sale. Cashiers see their own bills, administrators see all.
- Desktop, POS and upgrade E2E cover a failed print and retry, all three paper sizes, and preservation of earlier receipts and print jobs.

## 2026-12-31 — v0.5.0-alpha.1 (branch build, unreleased)
- GitHub CI 52961920618 and Windows installer 52961920549 passed at e20b239.
- F13/F14 Billing adds barcode and SKU entry, product search, separate rates per SKU, discounts, split payment, confirmation and a saved receipt view. The cashier can retry an uncertain confirmation with the original request ID while the dialog is open. No automatic offline submission.
- Server CI 52959202420 passed at 044877e. Added a separate POS Electron test and screenshots to the CI matrix.
- F13/F21 migration 20 adds a server transaction for fully paid non-GST walk-in sales. It records the invoice, line prices, distributed discounts, payment split, stock allocations, journal, audit and local outbox together. No installer or shop database change in this checkpoint.

## 2026-12-31 — v0.4.0-alpha.5 (branch build, unreleased)
- Verified the installed alpha.2 to alpha.5 Windows upgrade and stock persistence after restart. Added restart coverage to purchases E2E.
- All seven CI jobs (52950673093) and Windows packaging (52950673082) passed at 10ec7f7. Verified downloaded installer checksum and reviewed stock screenshots. Owner PC review pending.
- F09 migration 19 separates available, reserved, quarantined and damaged pieces held in store. Transfers preserve onsite quantity, record a cost snapshot and use the original batch or count lot. Releasing quarantined or damaged goods for sale or reservation requires inspection.
- Stock cards show total onsite, available and held quantities. Move stock previews changes and records the reason. Filter available variants by 30, 60, 90, 180 or 365 days without any stock movement. Internal transfers restart this interval.

## 2026-12-30 — v0.4.0-alpha.4 (branch build, unreleased)
- CI 52781290709 and Windows installer 52781290513 passed on b82b829.
- F09/F10 migration 18 adds category stock defaults and sellable stock counts. Variant and product settings keep priority.
- Each confirmed variance records a reason, a movement and the value change using weighted average cost. Shortages consume the oldest batches first. Surplus creates a separate count lot. A first positive balance requires a unit cost and cost permission. A count at the existing balance leaves inventory unchanged.
- Inventory has Physical count and Category limits for stock managers. A count is reviewed before it is posted, and the last 10 are listed.
- Edit and History in the product table stay in view in a small window.

## 2026-12-30 — v0.4.0-alpha.3 (branch build, unreleased)
- GitHub CI 52773785903 and Windows installer 52773785745 passed on df0f2b9.
- F10/F24 migration 17. Added a daily reminder time, 24-hour snooze, atomic bulk stock limits and suggested quantities for reorder drafts.
- In Stock, set a shop reminder time or pause one alert for 24 hours. In Inventory, select up to 50 variants to change limits together. Reorder opens an editable purchase draft using target minus available and outstanding sent or confirmed quantities. The user selects the dealer and rate. Saving a draft leaves stock unchanged.
- Group related features into one alpha. Keep automated CI on pushes and pull requests. Build Windows installers on desktop version batches, version tags or manual request.

## 2026-12-30 — v0.4.0-alpha.2 (branch build, unreleased)
- GitHub CI 52769338714 and Windows installer 52769338667 passed on 7c4176c.
- F10/F24 migration 16. Home and Stock show alerts when an active variant falls below its configured minimum. Replenishment to the minimum closes the alert. Stock retains resolved history. Variants without a minimum can still show out of stock in Inventory.
- The local server schedules one in-app summary at 09:00 shop time. After downtime it catches up the latest due day for shortages still open. No cloud or OS push.
- Fixed refresh of connected clients when another user changes a stock limit.

## 2026-12-30 — v0.4.0-alpha.1 (branch build, unreleased)
- GitHub CI 52765263331 and Windows installer 52765263018 passed on 7958bf9.
- Started M04 after owner PC review. F10 migration 15 records versioned stock limits per store and variant. Users with stock.manage can set minimum, critical and target quantities or restore the product setting.
- Inventory displays availability and a text status per size and colour. Filter to low, critical and out-of-stock variants. Replenishment updates the list. Scheduled alerts are pending.

## 2026-12-30 — v0.3.0-alpha.9 (branch build, unreleased)
- GitHub CI 52762146781 and Windows installer 52762146790 passed on 86d9538.
- M03/F08 and F19, migration 14. Choose **Receive now, add invoice later** to record stock at estimated rates. Open the receipt and choose **Add supplier invoice** to enter actual rates, charges, an optional photo and payment.
- Each delivery accepts one invoice. The dealer, accepted variants, quantities and bonuses stay fixed. Original delivery details remain searchable. The journal clears the estimate and posts the actual payable without adding pieces again.

## 2026-12-30 — v0.3.0-alpha.8 (branch build, unreleased)
- GitHub CI 52753306159 and Windows installer 52753306165 passed on 92a8601.
- M03/F08, migration 13. A delivery can have fully rejected variants or be refused in full. Rejection records keep the dealer, reference, date, order link, variant snapshots, reasons and optional photo. Only accepted items post to inventory and supplier accounts.
- The purchase history distinguishes partial and full rejection. Use a distinct delivery reference for a full rejection, then the actual supplier invoice on replacement. Each reference must be unique per dealer.
- Fixed repeated rupee symbols in receipt details.

## 2026-12-30 — v0.3.0-alpha.7 (branch build, unreleased)
- GitHub CI 52727984977 and Windows installer 52727985078 succeeded for 7ae198a.
- M03/F08, migration 12. A new direct or order-linked receipt can include one optional invoice photo and rejected quantities with reasons on lines with accepted stock. Rejected pieces remain outstanding and do not enter stock or the payable.
- Select a JPEG or PNG up to 12 MiB. The app saves a compressed JPEG copy up to 2,000 pixels on the longest side in the shop database. Keep the original invoice separately. No PDF, multi-page or post-confirmation edit support in this trial.
- Purchase administrators with cost access can open the photo on demand. Attachment and view events are audited. Approved receipts, photos and rejection details are immutable.
- A delivery with no accepted items or a rejection-only variant still needs a separate workflow. Goods already accepted belong to purchase returns (F17).

## 2026-12-30 — Master Plan V1.12
- Added F34/T31. Keep same-version offline Windows repair as a permanent release requirement. The existing one-click Setup restored a damaged application archive on the test PC without a manual uninstall. Added a disposable regression case to the installer suite and bilingual recovery instructions to README.
- Program repair preserves the separate shop data directory. A damaged database needs verified backup recovery.

## 2026-12-30 — v0.3.0-alpha.6 (branch build, unreleased)
- Commit 54102e2 on m03-purchase-stock passed GitHub CI 52719289864 and Windows installer build 52719290144. Screenshot and installer artifacts available at verification time.
- M03/F08/F09/F18/F19/F22. Migration 11 adds line amounts in paise, HSN snapshots, bonus quantities and invoice-linked supplier payments. The receipt and initial payment commit together. Later payments have independent request IDs and balanced journal entries.
- Stock → Purchases → Receipt details shows the original bill, paid amount, invoice balance, recording form and dealer statement. Bank and UPI entries require a reference. No funds are transferred.
- Enter line discount, freight and GST amounts from the invoice. The trial includes all tax in gross inventory value pending accountant review. No automatic rates or input tax credit. Excess payments are blocked until advances are supported.

## 2026-12-30 — v0.3.0-alpha.5 (local, unpublished)
- M03/F07–F09, F19. Stock → Orders now tracks delivery dates, supplier rates and outstanding quantities per variant. Marking an order sent records the status locally. It sends no message.
- Migration 10 adds order headers, items and an optional link on receipts. Each invoice posts stock and payable in the original receipt transaction. Order creation has no financial or inventory effect.
- Trial limits include fixed draft lines, cancellation only before receiving goods, and a distinct invoice per receipt. No supplier payments or separate GST calculation yet. See PROJECT_STATUS.md for evidence.

## 2026-12-30 — Local alpha.4 review (83ad99d)
- Verified installer checksum, lint, typecheck and 71 tests. Packaged Windows desktop passed 19 checks including simulated LAN pairing. Preserved three existing synthetic screenshots for PC review.
- No release or application changes. Owner review remains pending before purchase orders. See PROJECT_STATUS.md for deferred checks.

## 2026-12-29 — Master Plan V1.11 (UI/UX upgrade approved)
- Added F33 and M02.1 (planned app v0.2.1), before M03: centralized professional light/dark theme, responsive layouts, icon navigation, reusable UI components, catalog/list/detail, accessible controls, future dashboard and retail screens without fabricated data.
- Added T26–T30 acceptance gates, screenshots and UI regression; existing privacy/security and offline requirements unchanged.
- M02 catalog branch code and successful CI/Windows installer build observed; full M02 feature evidence still needs review. Resume from current branch, not M00. This is a documentation-only update, not an app release.
- V1.10 remains accessible in Git history; no old feature IDs removed.

## 2026-12-29 — Master Plan V1.10
Consolidated first persistent development package; code and hardware tests not started.
- V1.0 prior chat: complete retail modules.
- V1.1: separate Profit tab removed, visibility default OFF.
- V1.2: shared React cross-platform frontend.
- V1.3: local-only Electron/SQLite, one-click EXE, Android LAN and no mandatory cloud.
- V1.4: full backup, CSV import/export, offline portable read-only snapshot.
- V1.5: mobile scan/POS/print and live dashboard.
- V1.6: shop-branded barcode templates, MRP/discounted rate, bulk labels.
- V1.7: admin dealer trace, batch and optional piece tracking.
- V1.8: default collapsed dealer details, lazy fetch.
- V1.9: separate four-digit PIN required at each opening, relock.
- V1.10: Codex + Claude Code independent handoff, permanent feature IDs, architecture/acceptance specification and POC-first gate.

Earlier versions are historical chat decisions, not claimed to be existing saved releases. This baseline adds explicit conservative implementation decisions (read-only offline mobile mode, PIN grants, transaction and recovery rules) to make the project executable. Future revisions must preserve this document in history and record changes with user authorization.

## Application releases
### v0.3.0-alpha.4 — 2026-12-30 — product table and garment sizes (local, unpublished)
Owner request (ADR 0005): product table with one line per size and colour, showing purchase price, sale price (MRP), stock and status; fabric, HSN, GST %, low stock limit and PIN-locked dealer under the line; stock and price history. S to XXXL as buttons, waist sizes for jeans and trousers, ages for kids wear, numbers like 1, 2, 3 refused, sizes in shelf order. Ready-made garment categories and category buttons. CSV columns `gst` and `low_stock`. Migrations 8 and 9.
Change password and dealer PIN forms show their rule instead of only disabling Save, and keep the new value when the current password was wrong. Reported by the owner on alpha.3.

### v0.3.0-alpha.3 — 2026-12-30 — M03 PC review (local, unpublished)
Review fixes for the mobile trial: corrected dealer details are no longer dropped when a save is retried, a typed receipt is not lost by a stray click or Escape, readable secondary text, Hindi layout and wording on the dealer page. Test fix for backups in upgraded shops. No database change after migration 7. Upgrade of a real v0.2.0 shop tested. Evidence: PROJECT_STATUS.md.

### v0.3.0-alpha.2 — 2026-12-29 — M03 second mobile trial (unpublished)
Partial F08/F09/F19: direct accepted supplier receipt, variant stock/batch/movement and balanced purchase inventory/payable journal in one transaction; idempotency, duplicate invoice guard and immutable snapshots. Permission-safe stock view and admin-only purchase/history, bilingual UI; migration 7. Final code commit 8b052906537cd733a415ebdbf91462fe85ed82dc: CI 52576564065 passed all 7 jobs, 63 tests, lint and typecheck; purchase E2E incl. mobile-width draft/cancel passed; installer build 52576564107 passed. Seven screenshots retained in Actions artifact 18168461155; installer artifact 18166958515. Receipt confirmation total stays visible. Physical tests Not Run. No real accounting use; PO, tax split/ITC, discounts/freight/bonus, payments, other stock buckets and journal sources remain pending. Alpha.1 branch preserved.

### v0.3.0-alpha.1 — 2026-12-29 — M03 mobile trial (unpublished)
F06 partial: admin/owner dealer master, contact and GST/PAN, credit terms/limit, searchable list, archive/restore, validation, audit, migration 6; shared responsive UI with Hindi/English. Integration tests and Electron UI screenshots workflow added. Real payment, purchase, ledger, return, and barcode PIN reveal remain future work. First CI found a Typography type mismatch and resize assertion; fixed both. Commit 097def5e48cb passed all 6 CI jobs, 60 tests and Windows installer build. Four screenshots: `docs/screenshots/v0.3.0-alpha.1/`. Actual install and physical device tests Not Run. No old branch modified.

### v0.2.1 — 2026-12-29 — M02.1 (local, unpublished)
F33: central theme with Light, Dark and System; new shell with icon menu, store name, connection state and account menu; phone layout with bottom bar and cards; dashboard with real counts only; product table, picture view, photos and size × colour matrix; reworked sign-in, setup, recovery, settings, backups, pairing and test screens. No screen or permission was removed.
Fixes for M02: search key of corrected names (migration 5), atomic activity log for photos, barcode removal and corrected names, variant limit in CSV import.
Known issues: unsigned installer, unencrypted backups, physical tests not run. Results: PROJECT_STATUS.md. Screenshots: `docs/screenshots/v0.2.1/`.

### v0.2.0 — 2026-12-29 — M02 (local, unpublished)
F03 F04 F05 F11: products with photo, categories, brands and archive; size and colour variants with their own SKU; MRP, default price, lowest price and expected cost with a permanent price history; shop barcodes and mapped company barcodes; search and scan lookup; CSV import; correcting list names; permissions `catalog.manage` and `price.manage`. Migration 4. F30 F32: GitHub workflow that builds the installer, and a completed lock file.
Known issues: unsigned installer, unencrypted backups, no stock yet, physical tests not run. Results: PROJECT_STATUS.md.

### v0.1.0 — 2026-12-29 — M01 (local, unpublished)
F01 F02 F21 F29 F32: first-run shop setup, shop settings with GSTIN check and logo, users with six roles, owner-editable permissions, sign-in with lockout, owner recovery code (new, approved 2026-12-29), dealer PIN setup, profit visibility settings (default off), append-only activity log, password required for restore, navigation in Hindi and English. Migration 3. All API routes now need a signed-in user.
Known issues: unsigned installer, unencrypted backups, dealer PIN not used yet, physical tests not run. Results: PROJECT_STATUS.md.

### v0.0.1 — 2026-12-29 — M00 POC (local, unpublished)
F25 F26 F29 F30: desktop shell with its own local server, SQLite with migrations 1–2, idempotent sample record, backup and restore, PDF/system printing with retry, LAN pairing over pinned HTTPS, offline barcode decoding, Windows installer. Android source is included but not compiled.
Known issues: unsigned installer, unencrypted backups, no login, physical tests not run. Results: PROJECT_STATUS.md.

For every future release record feature IDs, exact changes, migrations, tested/untested cases, artifact checksums and known issues.
