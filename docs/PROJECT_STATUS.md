# Project status

Date: 2026-12-31
Current milestone: **M05 in progress (local branch `m05-pos`, installed version v0.5.0-alpha.5)**. Owner decision 2026-12-30 — run automated tests after significant features, commit safe checkpoints, group two to four related features per alpha installer and reserve owner PC acceptance for major milestones. Keep deferred hardware and production gates open.
Owner decision 2026-12-29: create a separate trial branch and validate via GitHub Actions from mobile before trying the Windows EXE on a real PC. M00 Android, clean-PC and paper-print gates remain open.
Baseline: v0.2.1 commit 311cd0cc8c38875f36dbe6a1fd02ac39b82abaff; CI run 52524273467 and installer run 52524273606 succeeded; actual screenshots in docs/screenshots/v0.2.1. No physical-device acceptance implied.

## M05 Sell below the lowest price from the bill (v0.5.0-alpha.7, 2027-01-01)
- Owner decision, 2027-01-01: selling below the lowest price must be accepted in the bill itself, without opening the product.
- [x] F05/F13. Anyone with price.manage (owner, admin and manager by default) sees a warning and confirms with "Sell at this price". No PIN or reason is asked. The product keeps its lowest price.
- [x] Below purchase cost, only an owner or admin who may see cost can accept, after a loss warning. Implementation choice, not yet confirmed by the owner. Others are told only that the price is below the allowed limit.
- [x] A cashier cannot accept a low price. They can hold the bill; the owner or an admin opens it from Held bills and sells it. Each accepted sale is audited as sale.price.exception with item, lowest price and sold price. MRP stays a hard limit.
- [x] Node 24 full suite 107/107, lint, typecheck. UI, catalog, access, dealers, purchases and gallery E2E passed on the development build. Packaged alpha.7 passed POS (₹698 against ₹700, and a sale below cost), customer E2E and the unpacked alpha.6 → alpha.7 upgrade. Reviewed [the bill](screenshots/v0.5.0-alpha.7/sell-below.png).
- [x] Built unsigned artifacts/v0.5.0-alpha.7/GarmentStorePOC-Setup-0.5.0-alpha.7-x64.exe locally. SHA-256 fddcd75b13dd3fb1405e720eb6cc02a6f8a5420f00fdbb42c89162e0441e3a24.
- [ ] Not Run — alpha.7 setup execution, remote CI for alpha.7, physical Android, scanner, paper print and accountant review.
- [ ] Next in M05: cancellation reversal and GST rules.

## M05 Clear reasons when a sale is declined (v0.5.0-alpha.6, 2027-01-01)
- Owner report, 2027-01-01: a shirt could not be sold. Rate ₹799 less ₹1 less a bill discount of ₹100 is ₹698, below its lowest price of ₹700. Stock, cost and supplier invoice were fine, checked in a copy of that day's automatic backup. The rule worked; the message named only "stock, rates and pending supplier invoices".
- [x] F13 billing now warns before review when an item falls below its lowest price, with the price, the amount after discounts and the shortfall. Only people who manage prices or the catalog see it.
- [x] A declined sale names the item and the reason: above MRP, below the allowed price, not enough stock, or dealer bill missing. Below lowest price and below cost read the same, so neither is disclosed to a cashier.
- [x] Node 24 full suite 106/106, lint, typecheck. UI, catalog, access, dealers and purchases E2E passed on the development build. Packaged alpha.6 passed POS (including the reported bill), customer and gallery E2E and the unpacked upgrades from alpha.4 and alpha.5. The upgrade test no longer expects a pre-migration backup when the database version is unchanged.
- [x] Reviewed [the warning](screenshots/v0.5.0-alpha.6/below-floor.png).
- [x] Built unsigned artifacts/v0.5.0-alpha.6/GarmentStorePOC-Setup-0.5.0-alpha.6-x64.exe locally. SHA-256 be086c59887c62d81191ff5525a3efb5165f632b1fb53408c0e56430f891e1bf.
- The owner PC ran v0.5.0-alpha.5 on 2027-01-01 after v0.4.0-alpha.5; app.log shows a normal start and a pre-migration backup.
- [x] GitHub CI 53172289137 and Windows installer 53172289186 passed at 1603a63. This includes the customer width check that failed for alpha.4.
- [ ] Not Run — alpha.6 setup execution, physical Android, scanner, paper print and accountant review.

## M05 Old customer balances and reorder from the gallery (v0.5.0-alpha.5, 2026-12-31)
- [x] F15 migration 24. A role with accounts.manage can enter one old balance per customer from the paper book, with date and note. It posts customer_receivable against opening_equity, never sales or cash, and counts toward the credit limit for new credit. Entry itself is not blocked by the limit.
- [x] Collections settle the old balance first, then the oldest bill. A wrong old balance is taken back with a reversing entry and a reason, only while nothing was received against it. Records cannot be edited or deleted. Tests reconcile journal, openings, bills and allocations.
- [x] F35/F08 Order again in the gallery. After the PIN, each past bill can start a purchase order draft with the same dealer, sizes, pieces and rate, all editable. No stock or payable changes. An archived product must be restored first; for an archived dealer another one has to be chosen.
- [x] Node 24 full suite 106/106 (13 files), lint, typecheck and build. UI, access, catalog, dealers and purchases E2E passed on the development build. Packaged alpha.5 passed POS, customer and gallery E2E and the unpacked alpha.4 → alpha.5 upgrade, with customer credit, collection and a held bill preserved.
- [x] Reviewed [old balance](screenshots/v0.5.0-alpha.5/old-balance-hi.png), [entry](screenshots/v0.5.0-alpha.5/opening.png) and [reorder](screenshots/v0.5.0-alpha.5/reorder-phone.png).
- [x] Built unsigned artifacts/v0.5.0-alpha.5/GarmentStorePOC-Setup-0.5.0-alpha.5-x64.exe locally. SHA-256 fcdda22f2c98d1ba4e74874598e5ffba72b76c48ee0f3528e2f3395caae21da8. Installed shop remains at v0.4.0-alpha.5.
- [ ] Not Run — setup execution and same-version repair, remote CI for alpha.5, physical Android, scanner, paper print, accountant review (including opening_equity) and owner PC review.
- [ ] Next in M05: GST billing rules, price exception approval and cancellation reversal. Later: advances, due reminders and statement print.

## M05 Customers, credit and photo gallery (v0.5.0-alpha.4, 2026-12-31)
- GitHub at 38c5432: Windows installer passed. CI 52977570384 failed in one job, e2e:customers, with "billing-credit overflow at 360"; the other jobs passed. The test measured the width immediately after resizing. The same check passes on this PC, so a redraw delay is the likely cause but not proven. Since alpha.5 the check allows two seconds to settle and names the elements if the overflow stays. Confirm on the alpha.5 CI run.
- [x] F15 migration 23. Customers have a name, phone, address, note and credit limit. The limit starts at 0, which means no credit, and only a role with accounts.manage can change it. One phone number belongs to one customer.
- [x] Billing can take part or all of a bill on credit for a chosen customer, with an optional due date. The limit is checked inside the sale transaction, so two counters cannot pass it together. The receipt shows customer, credit and due date. Held bills and the open bill keep the customer.
- [x] Receive payment settles the oldest bill first and cannot exceed the balance. The balance comes from the journal; tests reconcile journal, bills and allocations. When the answer is lost, only the same payment can be sent again. E2E found that this retry was blocked by the refreshed balance; fixed before the build.
- [x] F35 owner request, 2026-12-31. Gallery lists every product with a photo, newest first, also sold out or archived. A photo opens facts, stock per size, sales and dates. Dealer, invoice, quantity and purchase rate appear for owner/admin after the PIN and lock again on closing, hiding or after a minute.
- [x] The phone menu slides sideways because eight or more pages no longer fit.
- [x] Node 24 full suite 105/105 (13 files), lint, typecheck and build. After that run only the phone menu width changed; lint, typecheck and UI 9/9 were repeated. Access 9/9 and dealers passed. Catalog 8/8 and purchases passed before the menu change. Packaged alpha.4 passed POS, customer and gallery E2E and the unpacked alpha.3 → alpha.4 upgrade with 14 desktop checks, backup, restore and a held bill preserved.
- [x] Reviewed [gallery](screenshots/v0.5.0-alpha.4/gallery-phone-hi.png), [gallery item](screenshots/v0.5.0-alpha.4/item-desktop.png), [customer](screenshots/v0.5.0-alpha.4/customer-hi.png) and [credit receipt](screenshots/v0.5.0-alpha.4/credit-A4.pdf).
- [x] Built unsigned artifacts/v0.5.0-alpha.4/GarmentStorePOC-Setup-0.5.0-alpha.4-x64.exe locally. Verified SHA-256 d0e91f1b15a1adf3dc5ba6a96e656a02a55e7abd0e5a04389d9e8656c97bbaad. Installed shop remains at v0.4.0-alpha.5.
- [ ] Not Run — setup execution and same-version repair, remote CI for alpha.4, physical Android, scanner, paper print, accountant review and owner PC review.

## M05 Hold and resume bills (v0.5.0-alpha.3, 2026-12-31)
- [x] GitHub CI 52972425280 and Windows installer 52972425240 passed at 2a157d1.
- [x] F13 migration 22. Hold bill saves the cart on the shop PC with an optional name. It reserves no stock, posts no money and takes no invoice number. Payment amounts are not kept. A cashier sees their own held bills, an administrator all of them. Up to 50 open bills per user.
- [x] Resuming only reads the bill. It closes inside the sale transaction, so two counters cannot sell the same held bill twice. A stale copy cannot overwrite, sell or discard a newer one. Discarded bills keep their record.
- [x] The open bill is also kept on the device for each user and returns after the app closes. If the app closed while a confirmation was unanswered, the same bill opens for a manual retry with its original request ID. Nothing is sent by itself. This copy is not part of a shop backup; held bills are.
- [x] Node 24 full suite 100/100 (11 files), lint, typecheck and build. Development UI 9/9, catalog 8/8, access 9/9, dealers, purchases and POS E2E passed. Packaged alpha.3 passed POS E2E and the unpacked alpha.2 → alpha.3 upgrade with 14 desktop checks, pre-migration backup and restore.
- One POS run and one purchases run timed out starting Electron while a second app was starting on this 8 GB PC. Both passed when repeated alone; no assertion failed.
- [x] Reviewed [hold](screenshots/v0.5.0-alpha.3/hold-phone.png), [held bills](screenshots/v0.5.0-alpha.3/held-bills-phone.png) and [resumed bill in Hindi](screenshots/v0.5.0-alpha.3/resumed-phone-hi.png).
- [x] Built unsigned artifacts/v0.5.0-alpha.3/GarmentStorePOC-Setup-0.5.0-alpha.3-x64.exe locally. Verified SHA-256 571dc59b57f1ac4b6958b1635f733f1fec65e52bbf19308ee33cc6726ec0b267. Installed shop remains at v0.4.0-alpha.5.
- [ ] Not Run — setup execution and same-version repair, physical Android, scanner, paper print, accountant review and owner PC review.

## M05 Bill history, PDF and reprint (v0.5.0-alpha.2, 2026-12-31)
- [x] GitHub CI 52967915268 (8/8 jobs) and Windows installer 52967915377 passed at 05fe2bd.
- [x] F14 migration 21 lets a print job belong to a saved sale. Billing → Bill history searches by invoice number, 20 per page. A cashier sees only their own bills; an administrator sees the whole shop. After the app is closed, a confirmed bill can be found here instead of being entered again.
- [x] Save a PDF or send to a system printer in A4, 80mm or 58mm. Printing reads the saved receipt and never writes sale, payment or stock. Once a print was accepted or its result is unknown, the next one needs confirmation and is marked COPY / प्रतिलिपि. A failed print can be repeated without that mark. The PDF is stored in the shop PC's receipts folder; a paired client requests it but does not download it.
- [x] Node 24 full suite 97/97 (11 files), lint, typecheck and build. Electron POS, desktop upgrade, access 9/9, purchases, catalog 8/8, dealers and UI 9/9 passed on the development build.
- [x] Packaged alpha.2 passed POS E2E (blocked PDF folder, retry, A4/80mm/58mm, one sale, unchanged stock) and the unpacked v0.5.0-alpha.1 → alpha.2 upgrade with 14 desktop checks, pre-migration backup and restore. The earlier paid receipt and technical print job were preserved.
- [x] Reviewed [bill history](screenshots/v0.5.0-alpha.2/printed-history-phone.png), [A4](screenshots/v0.5.0-alpha.2/invoice-A4.pdf) and [58mm copy](screenshots/v0.5.0-alpha.2/invoice-58mm.pdf).
- [x] Built unsigned artifacts/v0.5.0-alpha.2/GarmentStorePOC-Setup-0.5.0-alpha.2-x64.exe locally. Verified SHA-256 8be0d45171cf81ac786d92716e537cbd4b13262177f74ee7d5646db613ac2fe9. Installed shop remains at v0.4.0-alpha.5.
- [ ] Not Run — setup execution and same-version repair, paper printing on any size, physical Android, scanner, accountant review and owner PC review. The 58mm and 80mm page is a fixed 200 mm long, so short bills leave blank paper and long bills use several pages. Check this on a real roll printer.

## M05 Billing (v0.5.0-alpha.1, 2026-12-31)
- [x] GitHub CI 52961920618 and Windows installer 52961920549 passed at e20b239.
- [x] Lint, typecheck, build, purchases and POS Electron checks passed after fixing inactive billing fields interfering with product search and updating keyboard navigation checks for Home → Billing → Products.
- [x] Windows unpacked v0.4.0-alpha.5 → v0.5.0-alpha.1 passed all 14 desktop checks plus migration, backup and restore with reservations, original allocation and count lot. Packaged POS E2E passed the lost-confirmation retry and checked 360/390/430/1093/1366/1920 px in English and Hindi. Development UI 9/9, catalog 8/8, access 9/9 and dealer checks passed. Node 24 full suite 95/95.
- [x] Built unsigned artifacts/v0.5.0-alpha.1/GarmentStorePOC-Setup-0.5.0-alpha.1-x64.exe locally. Verified SHA-256 526fd11876d1ce7a1cc49107d66f042cc88a2ec55b1a180a51613e6467da9aea. Setup execution and same-version repair Not Run. Installed shop remains at v0.4.0-alpha.5.
- [x] F13/F14 Billing requires sales.bill. Search by name/SKU or enter a barcode. Repeated scans combine unchanged lines. Separate rate adds a line. The cart stays in memory while navigating in the same session. Check actual payments before confirming.
- [x] Electron POS test used four pieces on three lines. ₹3,150 less ₹50 item discount and ₹100 bill discount matched ₹1,000 cash, ₹1,500 UPI and ₹500 card. The first confirmation response was dropped after commit. Explicit retry returned the receipt with remaining quantities 1 and 3. Reviewed [desktop](screenshots/v0.5.0-alpha.1/billing-desktop.png), [Hindi cart](screenshots/v0.5.0-alpha.1/cart-phone-hi.png), [review](screenshots/v0.5.0-alpha.1/review-phone-hi.png) and [receipt](screenshots/v0.5.0-alpha.1/receipt-phone.png).
- [ ] No durable cart or offline replay. Physical Android, scanner, paper print, tax validation and owner PC review remain Not Run. Invoice history and PDF/reprint were added in alpha.2.

## M05 sale confirmation (2026-12-31, development)
- [x] Node 24 tests 95/95 (11 files), lint, typecheck and build passed. T05/T06 partial coverage includes a paired client competing with desktop for the last piece, repeated SKU rates, split payment, replay after restart, forced rollback and cost reconciliation across two batches and a surplus lot. The four-piece example uses three lines and two variants.
- [x] Windows unpacked alpha.5 to development build passed 14 desktop checks plus pre-migration backup, restore, integrity, foreign keys and preserved movement, batch, count lot and reservation origin in an isolated synthetic shop. Not Run for M05 — GitHub CI, owner review, installer, physical Android, scanner, printer, sale PDF or accountant validation.
- Continued after the owner's instruction following installed M04 checks. Manual owner review of M04 has not been reported.
- [x] F13/F21 migration 20. POST /sales requires sales.bill and a fresh request ID per sale. Retries by the same user and channel return the saved receipt. A server-generated financial-year sequence, item and proportional bill discounts, separate rates for repeated SKUs, split payments, FIFO allocations, weighted COGS, journal, audit and outbox are committed together.
- [x] Server CI 52959202420 passed on 044877e.
- [ ] Initial scope is fully paid non-GST walk-in sales. Reject GST stores, pending supplier invoices for the variant, above-MRP or below-floor/cost sales and incomplete payments. Price exception approval, tax rules, credit, history, holds, reversal, printing and outbox processing remain pending.

## Onsite stock and inactivity (v0.4.0-alpha.5, 2026-12-31)
- [x] [Windows installer 52950673082](https://github.com/punitsinghthakur/Garment-Store-Development-Starter-V1.10/actions/runs/52950673082) passed at 10ec7f7. Downloaded the unsigned EXE (artifact 18322394847). Its SHA-256 matched the CI build log and bundled checksum file, 0935966d5d1ae81fdca98a972a2bac45070cba463861845859dae76f7e9cd7ed.
- [x] Windows Electron UI 9/9 (Hindi and English at 360, 390, 430, 1093, 1366 and 1920 px), catalog 8/8, access 9/9 and dealer E2E passed. Unpacked alpha.4 to alpha.5 upgrade passed 14 desktop checks and pre-migration backup. After migration and restore the original receipt batch (7), surplus lot (2), movement IDs and available balance (9) survived. SQLite integrity and foreign keys checked.
- [x] Local unsigned installer artifacts/v0.4.0-alpha.5/GarmentStorePOC-Setup-0.4.0-alpha.5-x64.exe built with compression level 3. Verified SHA-256 77b551d368927fce6ee451b5bc08e9d31594fe68cf038278e2738679dbbd88b0.
- [x] Migration 19 adds paired movements and FIFO allocation for available, reserved, quarantined and damaged stock. Ownership stays with the store. Transfers snapshot the pooled cost without changing total inventory value. Counts adjust available pieces at weighted cost across all onsite pieces. Inspection is required before releasing damaged or quarantined pieces into available or reserved stock.
- [x] Node 24 purchase integration suite passed 22/22 including replay, stale stock, permission checks, inspection, rollback, count lots, cost, restart and inactivity filtering. Typecheck passed.
- [x] Node 24 full suite 89/89, lint, typecheck, build and purchases Electron E2E passed. Reviewed [reserve](screenshots/v0.4.0-alpha.5/stock-reserve.png), [inspection](screenshots/v0.4.0-alpha.5/release-phone.png) and [stock totals](screenshots/v0.4.0-alpha.5/onsite-phone.png). Of 11 pieces, reserve 4, inspect and release 3, leaving 10 available and 1 reserved.
- [x] Inventory filters available variants by days since last movement (30/60/90/180/365). Transfers reset this interval. Sales-based ageing awaits sales. Count shortages use reasoned adjustments. A separate missing bucket remains open and dispatch/returns depend on M07.
- [x] [CI 52950673093](https://github.com/punitsinghthakur/Garment-Store-Development-Starter-V1.10/actions/runs/52950673093) passed 7/7 jobs at 10ec7f7. Reviewed the uploaded stock-reserve, release-phone and onsite-phone screenshots against the local results.
- [ ] M04 owner PC review before M05. On a test variant with 11 available, set minimum 10, critical 3 and target 20. Reserve 4 and check the low alert at 7. Snooze and resume reminders. Move 3 reserved pieces through inspection to available and check the alert resolves at 10. Physical count should show 10 available and 11 onsite. Reopen the app to check persistence.
- [x] Windows 10 PC in-place upgrade from installed alpha.2 with the verified GitHub alpha.5 Setup returned 0. Verified all 31 data files in an independent backup before setup. The default shop migrated from schema 16 to 19 with a pre-migration backup and opened at sign-in. Compared original columns across 20 tables against the backup. SQLite integrity, foreign keys, desktop and Start menu shortcut targets passed. Alpha.5 remains installed.
- [x] Installed EXE purchases E2E passed with an isolated synthetic shop. Added restart and sign-in assertions for 10 available, 1 reserved, 11 onsite, resolved stock status and prior physical count history. Lint passed. Owner review remains separate.
- [ ] Not Run on alpha.5 — same-version repair (T31), Android/LAN, scanner, camera, paper printer, clean/4 GB PC and accountant review.

## Category rules and physical counts (v0.4.0-alpha.4, 2026-12-30)
- [x] F09/F10 migration 18. Variant limits take precedence over the product minimum, then category defaults. Alert, inventory and reorder queries share the same rules. Stock managers can compare sellable stock against movement and batch totals. Count history includes unchanged counts. Stale counts, inconsistent balances and variances on uninvoiced receipts are rejected.
- [x] API checkpoint with Node 24. Purchase integration suite passed 20/20 and typecheck passed. Tests cover permission denial, category precedence, conflicting counts, retry, rollback, immutable records, weighted valuation, FIFO and restart.
- [x] Stock → Inventory has [category limits](screenshots/v0.4.0-alpha.4/category-limits.png) and a physical count per variant with [review before posting](screenshots/v0.4.0-alpha.4/shortage-review-phone.png), [surplus entry](screenshots/v0.4.0-alpha.4/surplus-count.png) and the [last 10 counts](screenshots/v0.4.0-alpha.4/count-history.png).
- [x] The first local build failed typecheck: the new `categoryHint` text overwrote the hint of the same name in the product form. Renamed, installer rebuilt, and catalog E2E now checks the product form hint. The earlier build with SHA-256 starting `1215f4dd` was replaced.
- [x] Fixed a known alpha.4 (v0.3.0) flaw: Edit and History stay [in view in a small window](screenshots/v0.4.0-alpha.4/product-actions-small-window.png). UI E2E checks this at every tested width that shows the table.
- [x] Final source on Node 24: 87/87 tests in 10 files, lint and typecheck. UI look and widths (Hindi and English, 360–1920 px), dealers, catalog (8 including 5,000 variants) and access (9) passed. Purchases E2E passed on the packaged program, including counts 5 → 3 → 11 and a matching count.
- [x] Unpacked v0.4.0-alpha.3 → alpha.4 passed 14 desktop checks and pre-migration backup. An existing receipt kept its movement ID, batch and quantity through migration 18 and a restore, with integrity and foreign keys clean.
- [x] One local unsigned installer for the group: `artifacts/v0.4.0-alpha.4/GarmentStorePOC-Setup-0.4.0-alpha.4-x64.exe`, SHA-256 `ee8650730402896c8ebbcff6e3ebe750ab8ce41c0857e9511e6e10b34d1a202f`.
- [x] Reviewed Claude co-authored b82b829. GitHub CI 52781290709 passed 87 tests, typecheck, UI (9), category limits and counts. Reviewed the phone shortage screenshot. Windows installer 52781290513 passed. Artifact 18252968964 matched the manifest and log SHA-256 `3c70b7a0ca20c505e134f569acc701e384a92310fc98e22499a2e88fb17327e7`. Local EXE checksum also matched its own manifest.
- [ ] Not Run for alpha.4 — installation on owner PC, physical Android/LAN, barcode hardware, camera, paper printer, clean/4 GB PC and accountant review.
- [ ] Owner PC review of M04. See alpha.5 above for stock buckets and inactivity.

## Stock controls and reorder drafts (v0.4.0-alpha.3, 2026-12-30)
- [x] Migration 17 and F10/F24 API checkpoint. Node 24 `scripts/verify.mjs test tests/integration/purchases.test.ts` passed 17/17, including permissions, clock boundaries, snooze and resume, stale writes, atomic bulk rules and expected receipts. No installer for this checkpoint.
- [x] Stock managers can set the [shop reminder time](screenshots/v0.4.0-alpha.3/reminder-time.png), [pause an alert](screenshots/v0.4.0-alpha.3/snooze-phone.png) for 24 hours, resume early and apply [bulk limits](screenshots/v0.4.0-alpha.3/bulk-limits.png) to up to 50 selected variants. Authorized purchase users can review a [reorder suggestion](screenshots/v0.4.0-alpha.3/reorder-phone.png), edit quantity, select dealer and enter the rate. Sent and confirmed orders count only their outstanding pieces. Drafts and cancellations are excluded.
- [x] Node 24 verify passed 84/84 tests in 10 files, lint and typecheck. Electron purchases passed changing 09:00 to 11:45, snoozing and resuming, applying limits to two variants and saving a draft for 15 with available quantity still 5. UI (9), dealers, catalog (8 with 5,000 variants) and access (9) passed. Hindi and English regression covered 360–1920 px.
- [x] One local unsigned installer at `artifacts/v0.4.0-alpha.3/GarmentStorePOC-Setup-0.4.0-alpha.3-x64.exe` with SHA-256 verified `39fca38a28f59f0b5573d7e639b7b1c767489fbf80df1987da5fe0ae45536cb9`. Unpacked alpha.2 → alpha.3 passed 14 automated desktop checks and pre-migration backup in a temporary shop. Existing PC installation unchanged.
- [x] GitHub CI 52773785903 passed all seven jobs on df0f2b9, including 84 tests, lint, typecheck and nine UI checks. Reviewed artifact 18251020781 at phone width. The shortage remained visible during snooze and the suggested quantity was 15 for target 20, available 5 and none incoming.
- [x] Windows installer run 52773785745 passed for the grouped push that changed apps/desktop/package.json. Downloaded artifact 18250746483. Its EXE SHA-256 `3301a1da169b1ecbfaa6496dc8b7c08b97bd2be3d5f86f6d94c516ddb5f9ed2c` matched both the manifest and the build log. GitHub warned about v4 actions targeting Node 20 running under Node 24.
- [ ] Not Run for alpha.3 — installer execution, owner PC review, physical Android/LAN, barcode hardware, camera, paper printer, clean/4 GB PC and accountant review.
- [ ] Next M04 work includes category defaults and F09 physical counting, reconciliation and adjustments. Owner PC acceptance at the M04 milestone.

## Stock alerts and daily summaries (v0.4.0-alpha.2, 2026-12-30)
- [x] Owner requested continuing from alpha.1. F10/F24 migration 16 opens one alert per active variant below its configured minimum. A variant override takes precedence over the product minimum. An unconfigured zero still shows out of stock in Inventory without generating an alert. Balance, product, variant and rule writes update alerts in their own transaction. A closed alert keeps its original quantity and minimum. Another shortage creates a new alert.
- [x] T07 covers changing severity, receipt replenishment, rule reset, recurrence, transaction rollback, archive, simulated paired read, permission denial, duplicate suppression and restart with two pending items. The local server checks at startup and every minute. Default reminder time is fixed at 09:00 shop time. Catch-up takes the latest due day only, excluding resolved alerts. Home and Stock display the active count and daily reminder in the connected app. Stock also retains resolved history. No OS push.
- [x] Corrected a stale Home trial notice and restored refresh on other clients after a stock limit changes. Screenshots show [Home](screenshots/v0.4.0-alpha.2/stock-alert-home.png), [active alert at phone width](screenshots/v0.4.0-alpha.2/active-alert-phone.png) and [resolved history](screenshots/v0.4.0-alpha.2/resolved-alert-desktop.png).
- [x] Node 24 `scripts/verify.mjs test --maxWorkers=2` passed 81/81 in 10 files. Typecheck and lint passed. Electron purchases, UI (9), dealers, catalog (8 including 5,000 variants) and access (9) passed. UI regression covered Hindi and English at 360–1920 px. The first packaging run was stopped to correct the trial notice. Rebuilt locally with compression level 3.
- [x] Unpacked v0.4.0-alpha.1 → alpha.2 passed 14 desktop checks and pre-migration backup. Unsigned `artifacts/v0.4.0-alpha.2/GarmentStorePOC-Setup-0.4.0-alpha.2-x64.exe` SHA-256 verified `bdde84db7a219fae822694594e938c7a1b9f37f01643a6b206029aa763066f4d`.
- [x] Verified test shop backup before local installation. Login screen appeared in 5.6 s, schema 16 integrity and foreign keys passed, 10 products, one receipt, one dealer and one user retained. Installed EXE passed active alert, Home, resolved history and purchase tests in a temporary synthetic shop.
- [x] GitHub CI 52769338714 passed all seven jobs on 7c4176c, including 81 tests, lint, typecheck and nine UI checks. Reviewed active and resolved screenshots from artifact 18249401002 showing the XL shortage at five pieces against a minimum of ten and its history after resetting the limit.
- [x] Windows installer 52769338667 passed. Downloaded artifact 18249675243 and verified the EXE SHA-256 `242836b11bb322563589be211b494a42f6acb9b1b65f042d18c6cb85e9b43861` against both the manifest and build log. PC installation used the local build. GitHub warned that v4 actions targeting Node 20 ran on Node 24.
- [ ] Not Run for alpha.2 — physical Android, actual LAN pairing, camera, barcode hardware, paper printer, clean/4 GB PC, overnight observation and accountant review.
- [ ] Owner PC review of Home, Stock and resolved alerts. M04 still includes snooze, schedule settings, category and bulk rules, reorder drafts and stock reconciliation/adjustments.

## Variant stock limits (v0.4.0-alpha.1, 2026-12-30)
- [x] Owner confirmed the alpha.9 PC review and requested M04. F10 migration 15 stores versioned limits per store and variant. In Stock → Inventory select **Stock limits** with stock.manage. Enter whole pieces with 0 ≤ critical < minimum ≤ target ≤ 100,000. Reset restores the product minimum where available. A variant without limits shows no limit set at positive quantities. Zero always shows out of stock.
- [x] Node 24 `scripts/verify.mjs test --maxWorkers=2` passed 79/79 in 10 files. Lint and typecheck passed. T07 threshold cases (minimum 10, critical 3) passed for 0 out, 3 critical, 7 low and 10 normal. Restart, reset, permissions, repeated save, stale write rejection and replenishment filtering passed. This covers current state, not scheduled notifications.
- [x] Purchases E2E passed with supplier billing and stock rules. Screenshots from a synthetic shop show [desktop inventory](screenshots/v0.4.0-alpha.1/stock-limits-desktop.png), [limits at phone width](screenshots/v0.4.0-alpha.1/limits-phone.png) and [filtered inventory](screenshots/v0.4.0-alpha.1/low-filter-phone.png).
- [x] Electron UI (9), dealers, catalog (8 including 5,000 variant import) and access (9) passed. T26–T30 regression included English and Hindi at 360–1920 px, theme persistence and no external loads.
- [x] Unpacked v0.3.0-alpha.9 → v0.4.0-alpha.1 passed 14 desktop checks plus pre-migration backup. Startup took 16.9 s under concurrent packaging. Local unsigned `artifacts/v0.4.0-alpha.1/GarmentStorePOC-Setup-0.4.0-alpha.1-x64.exe` SHA-256 verified `66b3898cef68b474036f7e120bcb2e17e01aa79b9646679150f023d2c21a644f`.
- [x] Verified backup before local installation. Existing shop login appeared in 6.6 s. Schema 15 integrity and foreign keys passed. Retained 10 products, one receipt, one supplier and one user. Installed EXE passed stock limits, filtering, reset and purchases with a temporary shop.
- [x] GitHub CI 52765263331 passed all seven jobs on 7958bf9, including 79 tests, lint, typecheck and stock limits E2E. Reviewed artifact 18247680162 at phone width. XL with five pieces shows low stock for minimum 10, critical 3 and target 20.
- [x] Windows installer 52765263018 passed. Downloaded artifact 18246223253 and matched the EXE SHA-256 `2ac5b5ee4e2903941e350bce8f576456d36a505bea22bbbc09316905892ac0a4` to the manifest and build log. PC testing used the local installer. GitHub warned that the v4 actions targeting Node 20 ran under Node 24.
- [ ] Not Run for this build — physical Android, LAN pairing, camera, barcode hardware, paper printer, clean/4 GB PC and accountant review.
- [ ] Owner PC review of limits, replenishment and filter. Next M04 work includes persisted alert episodes and daily reminder catch-up (F10/F24, T07), category and bulk defaults, reorder drafts and counted stock reconciliation/adjustments (F09).

## Receive stock before the supplier invoice (alpha.9, 2026-12-30)
- [x] M03 F08/F19 migration 14. In Stock → Purchases → New receipt, select **Receive now, add invoice later** and enter a delivery reference and estimated rates. Accepted pieces including bonuses enter inventory once. The estimated value is credited to goods received but not invoiced. Payments are blocked until billing.
- [x] Open **Receipt details → Add supplier invoice**. One invoice per receipt, with dealer, variants, quantities and bonuses fixed. The actual bill clears the estimate, adjusts inventory value by the difference and posts the supplier payable once. Record optional payment and photo here. Both references are searchable. Use a unique reference for each delivery to the same dealer.
- [x] Electron purchases passed. Received 3 pieces at ₹500, billed at ₹550 and recorded ₹500 paid. Stock went from 112 to 115 and remained 115 with ₹1,150 due. Synthetic screenshots show the [pending receipt](screenshots/v0.3.0-alpha.9/pending-receipt.png), [invoice entry](screenshots/v0.3.0-alpha.9/link-invoice.png) and [linked invoice at phone width](screenshots/v0.3.0-alpha.9/linked-invoice.png).
- [x] UI suite passed 9 checks including English and Hindi, theme persistence, 360–1920 px and no external loads. Dealer E2E, catalog (8) and access (9) passed.
- [x] Node 24 `scripts/verify.mjs test --maxWorkers=2` passed 78/78 in 10 files. Lint and typecheck passed. The first partial-order test attempted receipt against a draft and got 409. The final test checks that rejection, then sends and confirms the order before receiving. Both upward and downward cost adjustments passed.
- [x] Unpacked alpha.8 → alpha.9 passed 14 desktop checks and pre-migration backup. Startup under concurrent packaging took 38.1 s. Unsigned `artifacts/v0.3.0-alpha.9/GarmentStorePOC-Setup-0.3.0-alpha.9-x64.exe` SHA-256 verified `8857ec88e30d9a0f3bb681f34fa4cde7b951573993d77953c6229ff680bf5ec2`.
- [x] Verified a backup of the test shop before running the local installer. Existing login appeared in 5.1 s. Schema 14 integrity and foreign key checks passed with 10 products, one receipt, one dealer and one user retained. Installed EXE passed purchases E2E on a temporary shop.
- [x] GitHub 86d9538 passed all seven jobs in CI 52762146781, including 78 tests and stock 115 after invoicing. Reviewed linked invoice screenshot from artifact 18245414071 showing ₹1,150 due. Windows installer run 52762146790 passed, artifact 18246475413. Build log SHA-256 `1e6b5b1da7c11f060b8e0c2b620349e012d057177a14452dff7c3bbe29873161`. PC used the local build.
- [ ] Not Run on alpha.9 — LAN pairing, physical Android, scanner, camera, paper printer, clean or 4 GB PC and accountant review.
- [x] Owner confirmed the PC review before M04. Multiple attachments, advances and reversals remain open.

## Fully rejected deliveries and variants (alpha.8, 2026-12-30)
- [x] F08 migration 13 adds an immutable refusal record and variant snapshots. Rejected deliveries appear alongside receipts in Stock → Purchases. A refusal has no inventory, batch, payable or payment. Rejected pieces remain pending against an order. This is for goods refused at delivery. Already accepted goods belong to F17.
- [x] Select Reject this item in full per variant and enter quantity and reason. Rejecting every item switches the form to a delivery reference and date. Use a distinct reference for the refusal and an original invoice number on replacement. Duplicate references for the same dealer are blocked. No edit, payment or automatic cancellation of the outstanding order.
- [x] Local Node 24 verify passed 76/76 tests in 10 files, lint and typecheck. Tests cover replay, invalid financial inputs, photo retrieval, payment refusal, a mixed delivery and replacement against an order. Electron purchases E2E passed refusal of 100, then replacement 70 + 30. Receipt details show a single currency symbol.
- [x] Screenshots from the synthetic shop show the [refusal form](screenshots/v0.3.0-alpha.8/reject-delivery-phone.png), [zero-value refusal](screenshots/v0.3.0-alpha.8/rejected-details-phone.png) and [mixed receipt](screenshots/v0.3.0-alpha.8/receipt-rejection.png).
- [x] UI (9) and dealers passed. Catalog initially timed out waiting for the English field while setup was in Hindi. Updated the test helper to wait for the language control or English form, then verify the switch. Catalog (8), access (9) and lint passed on retry.
- [x] Unpacked alpha.7 → alpha.8 passed 14 desktop checks and pre-migration backup. Unsigned `artifacts/v0.3.0-alpha.8/GarmentStorePOC-Setup-0.3.0-alpha.8-x64.exe` SHA-256 verified `52fc426e59e302340b6460cda945e2600e26451d0fd3476b5ca04362f7d2ec95`.
- [x] Verified test shop backup and installed on the authorized PC. Existing login screen opened, schema 13 integrity and foreign keys passed, 10 products, one receipt, one dealer and one user retained. Installed EXE passed purchases E2E again with a temporary synthetic shop.
- [x] GitHub 92a8601 passed CI 52753306159 on 2026-12-30. All seven jobs passed, including 76 tests and full refusal with 100 pending. Dealer and purchase screenshots uploaded. Windows installer run 52753306165 passed, artifact 18241687894. Build log EXE SHA-256 27af704ba9beaed32c0df52a8a625a1ad21d86d64ba7d2ec617cb91a76ca6de2. This CI binary was not installed. The PC checks above used the local build.
- [ ] Not Run on alpha.8: LAN pairing, physical Android, scanner, camera, paper printer, clean or 4 GB PC, accountant review.
- [ ] Owner PC review before continuing. Check delivery outcomes, rejection reason, remaining order quantity and dealer balance. Multiple attachments, separate invoicing, advances and reversals remain outside this trial.

## Invoice photos and rejected pieces (alpha.7, 2026-12-30)
- [x] GitHub CI 52727984977 and installer 52727985078 passed for 7ae198a, verified on 2026-12-30.
- [x] F08 migration 12. Stock → Purchases → New receipt or Orders → Receive goods. One optional JPEG or PNG (up to 12 MiB) is converted to JPEG at up to 2,000 px, decoded and validated by the backend and stored with a checksum in SQLite. Only purchase administrators with cost access can fetch it. Keep original invoices separately.
- [x] Record rejected quantity and reason alongside a positive accepted quantity. Rejected pieces add no inventory or payable and do not count toward fulfilment. On an order the accepted and rejected quantities together must fit within the remaining ordered quantity for this delivery.
- [x] Local Node 24 typecheck and 75/75 tests passed. Includes invalid photo rejection, permissions, receipt replay, rollback, restoration, and 100 ordered → 70 accepted + 5 rejected → 30 still outstanding. Lint initially flagged a missing Buffer import in purchases.mjs and passed after correction.
- [x] Electron purchases, UI (9), dealers, catalog (8) and access (9) passed. Reviewed synthetic [photo viewer](screenshots/v0.3.0-alpha.7/invoice-photo.png), [phone preview](screenshots/v0.3.0-alpha.7/invoice-photo-phone.png) and [receipt](screenshots/v0.3.0-alpha.7/receipt-rejection.png). Receipt detail still repeats the ₹ symbol on some optional charge labels.
- [x] Local Windows upgrade.mjs alpha.6 → alpha.7 passed 14 desktop checks, prior login and records, and pre-migration backup. Unsigned `artifacts/v0.3.0-alpha.7/GarmentStorePOC-Setup-0.3.0-alpha.7-x64.exe` SHA-256 verified `a239b6f8efa6644a220270cd355025c9d1da0167cac940f7f5e3f8ceffedafcc`.
- [x] Installed on the authorized test PC after a verified backup. Existing sign-in screen opened. Database version 12 passed integrity and foreign key checks with 10 products, one receipt, one supplier and one user. Installed EXE purchase suite passed again with a temporary synthetic shop after the Buffer import fix.
- [ ] Not Run: LAN pairing on alpha.7, physical Android, paper printer, scanner, camera, clean and 4 GB PCs, accountant review.
- [ ] Owner PC review. Verify a photo stays readable and rejected pieces remain pending. Fully rejected deliveries, rejection-only lines, PDFs, multiple attachments and post-confirmation edits are not supported. Other M03 work remains open.

## Windows repair (V1.12, F34/T31, 2026-12-30)
- [x] Unsigned installer `artifacts/v0.3.0-alpha.6/GarmentStorePOC-Setup-0.3.0-alpha.6-x64.exe` SHA-256 verified `20971489f0257f36723181227541fc7e771424d25b4cb13447703c34a93258e7`. Packaged desktop --lan 19/19 passed with a simulated phone.
- [x] Installed alpha.6 over alpha.4 on the owner's test PC using Setup /S. Backup integrity verified before the update. App created a separate pre-migration backup and upgraded schema 9 → 11. Preserved 10 products, 1 supplier, 1 receipt and 1 user.
- [x] With the app stopped, saved the installed program archive and substituted a damaged test file. Ran the same Setup /S again without manually uninstalling. Original app.asar SHA-256 restored. All 10 data and backup files matched before and after. Desktop shortcut present, login screen opened, database integrity OK and zero foreign key violations. Existing NSIS behavior met this test without custom installation logic. The repaired installed EXE also passed purchases.mjs --exe using a separate synthetic shop, including 70 + 30, bonus stock and two payments.
- [ ] Not Run: interactive double-click repair, signing in as the existing owner after repair, full disposable e2e:installer lifecycle (its guard excludes an existing shop). Keep an offline copy of the matching installer. See README for repair and separate data recovery instructions.

## Purchase bills and dealer balances (alpha.6, 2026-12-30)
- [x] F08/F09/F18/F19/F22 partial, migration 11 on top of alpha.5 (a10403a). Gross line value in paise is billed quantity × base rate − discount + freight + entered GST. CGST/SGST and IGST cannot be combined. Bonus pieces increase the physical batch and balance without consuming ordered quantity. The product table shows the latest gross value per received piece rounded half up for display. Original amounts stay intact.
- [x] Initial payment commits with the receipt. Later payments require purchase administration, cost and account permissions. Each payment debits supplier payable and credits cash or bank. Dealer running balances come from the journal. Record only payments already made. Bank and UPI require a reference.
- [x] Node 24 local verify passed lint, typecheck and 74/74 tests in 10 files. Includes forced payment failure rollback, retries, overpayment rejection, access controls and T11 subset ₹65,000 − ₹20,000 = ₹45,000. The forced rollback test deliberately logs a SQLite error.
- [x] Electron E2E passed purchases, UI (9), dealers, catalog (8) and access (9). Reviewed [invoice lines](screenshots/v0.3.0-alpha.6/receipt-editor-desktop.png), [dealer statement](screenshots/v0.3.0-alpha.6/receipt-detail-desktop.png) and [phone layout](screenshots/v0.3.0-alpha.6/purchase-history-phone-width.png). Lint passed again after adding the optional purchase E2E executable path.
- [x] Windows unpacked upgrade alpha.4 → alpha.6 passed 14 desktop checks, retained sign-in and sample, and verified pre-migration backup. A separate integrity-checked backup of the installed test shop was saved before upgrade.
- [x] GitHub push 54102e2 on 2026-12-30. CI 52719289864 passed all seven jobs including 74/74 tests, desktop (13), catalog (8), access (9), UI (9), dealers and purchases. Dealer and purchase screenshot artifacts uploaded. Windows installer 52719290144 succeeded, artifact 18227464048. CI reports EXE SHA-256 6372f65bc9ab56c9e1f332f7e9746311286614d2dca07ffffd0b1d289703055b. The CI build was not installed. Repair evidence above is from the separate local build.
- [ ] Not Run on alpha.6: disconnected router, clean or 4 GB PC, physical Android, paper printer, USB scanner, camera and accountant review.
- [ ] Owner PC review. Check Stock → Purchases → Receipt details for invoice balances and dealer statement. Pending work includes accountant-reviewed GST/ITC and valuation policy, supplier advances, reversals, allocations, attachments, rejected goods and statement export. No production acceptance.

## Purchase orders and receipts (alpha.5, 2026-12-30)
- [x] F07/F08/F09/F19, migration 10. Stock → Orders has fixed draft lines, agreed rates and a delivery date. Mark sent records status locally. Confirm before receiving. Cancel only before the first receipt. Partial and full states derive from linked immutable receipt lines. Each receipt needs a different supplier invoice. Actual invoice rates may differ from agreed rates.
- [x] Node 24 local verify passed lint, typecheck and 72/72 tests in 10 files. T04 subset verified no stock or payable on order, 70 + 30 of 100, rejected wrong dealer, unrelated line, excess and competing final receipt, safe retries, matched balance, movements and journal. Payments still pending.
- [x] Electron E2E passed purchases including desktop print CSS isolation, dealers, catalog (8), access (9), UI (9). Lint rerun passed after test edits. Reviewed synthetic [partial receipt](screenshots/v0.3.0-alpha.5/order-partial-phone.png), [Hindi draft](screenshots/v0.3.0-alpha.5/orders-phone-390-hi-dark.png) and [completed order](screenshots/v0.3.0-alpha.5/order-full-desktop.png). Width checks covered 360, 390, 430, 1093, 1366 and 1920 px.
- [x] Windows upgrade.mjs with unpacked alpha.4 → alpha.5 in an isolated temporary shop passed 14 desktop checks and pre-migration backup check. Old sign-in and sample data survived. No external app requests observed. Installed shop unchanged.
- [x] Unsigned installer artifacts/v0.3.0-alpha.5/GarmentStorePOC-Setup-0.3.0-alpha.5-x64.exe built locally. SHA-256 verified af3d76c3e596b7726206435668b4253e6a6c58d758a5d48dddb58751008b031a.
- [ ] Not Run on alpha.5: GitHub CI, installer execution, desktop --lan, disconnected router, clean or 4 GB PC, physical Android, paper print, USB scanner and camera.
- [ ] Owner PC review. Try one order with two deliveries and distinct invoices, check the remaining quantities, linked receipts and print layout. Follow-up work includes order sharing, GST split, discount, freight, bonus, payments and dealer statement.

## Owner request: product table and sizes (alpha.4, 2026-12-30)
- [x] Built as described in ADR 0005: product table per variant, garment sizes and categories, GST % and low stock fields, stock and price history, PIN-locked dealer. Migrations 8 and 9.
- [x] Results on the developer PC: verify 71 tests, lint, typecheck; e2e purchases, dealers, catalog (8), access (9), ui look (8), ui widths (4) pass. After the last label change, lint, typecheck and ui look were rerun. With 5,000 variants the table query took a median of 42 ms.
- [x] Upgrade from the real alpha.3 program (database version 7) passed with 14 desktop checks.
- [x] The setup EXE was run on this PC over the owner's alpha.3 trial shop: backup made, database version 9, 10 products kept. Synthetic products, one dealer and one receipt (DEMO-001) were added there and checked in the installed app.
- Installer `artifacts/v0.3.0-alpha.4/GarmentStorePOC-Setup-0.3.0-alpha.4-x64.exe` (unsigned), SHA-256 `b10af4a08eff7bc9ca734b838ae0b441a6ee6323cb20ce3b4f4f75abd9e0048f`.
- Owner decision 2026-12-30: the shop installed on this PC holds test data only, and agents may test in it. Its credentials are not recorded here.
- [x] Local review of 83ad99d on 2026-12-30 with Node 24. Lint and typecheck passed, 71/71 tests passed in 10 files. Installer SHA-256 matched the value above. No reinstall.
- [x] Packaged alpha.4 Windows EXE in win-unpacked, temporary synthetic shop, desktop.mjs --lan passed 19/19. QR and mDNS, pinned HTTPS save, print relay, access removal, port closure and restart persistence passed with a simulated phone. First screen 12.383 s, working set 548 MB on an 8 GB PC.
- [x] Reviewed existing synthetic screenshots of the [desktop table](screenshots/v0.3.0-alpha.4/products-table-light.png), [Hindi phone layout](screenshots/v0.3.0-alpha.4/products-phone-390-hi-dark.png) and [purchase history](screenshots/v0.3.0-alpha.4/purchase-history-phone-width.png). UI suites were not rerun during this review.
- [ ] Not Run: GitHub CI for these commits, clean PC, 4 GB PC, Android, paper printer, USB scanner, camera.
- [x] Owner approved proceeding to F07/T04 on 2026-12-30. Individual manual observations were not supplied.
- Open: barcode label printing (M06), low stock alerts (M04), GST in bills (F22, accountant review).

## PC review of the mobile trial (alpha.3, 2026-12-30)
Branch `m03-purchase-stock`, on top of `mobile-trial/m03-purchase-stock` (88cfa9e). Local commit, not pushed; GitHub CI Not Run for it.
- [x] Reviewed all alpha.1 and alpha.2 code. No problem found in permissions, dealer and cost privacy, atomic posting, or migrations 6 and 7.
- [x] Fixed: retrying a dealer save after correcting the form silently dropped the correction (now refused with a message); a stray click or Escape discarded a typed receipt; secondary text colour was not applied in Dealers and Stock (MUI 9 needs `textSecondary`); squeezed Hindi Archived button; outdated dealer notice; double labels on dealer cards; empty message shown together with a load error.
- [x] Fixed a race in the desktop test: in an upgraded shop it could count the pre-migration backup instead of the new one. The app had restored the right backup.
- [x] `ui.mjs` now also visits Stock, Purchases and Dealers at every width in both languages.
- [x] Results on the developer PC: verify 63 tests, lint, typecheck; e2e dealers, purchases, access (8), catalog (8), ui look (7) and widths (4) pass. After the last label fix, lint, typecheck, dealers and ui widths were rerun; the others were not.
- [x] Upgrade: the real v0.2.0 program made a shop (database version 4), the packaged alpha.3 opened it with sign-in and data kept, a backup made before migration, and 14 desktop checks passed. First screen 10.7 s, 534 MB. It ran the unpacked programs in a temporary folder.
- [x] Installer `artifacts/v0.3.0-alpha.3/GarmentStorePOC-Setup-0.3.0-alpha.3-x64.exe` (unsigned), SHA-256 `68213636a34f24e7cd55457456cda8189d91d90bd56ab21f9ff5d4a567374f79`.
- [x] The owner installed alpha.3 over v0.2.0 on this PC on 2026-12-30; app.log shows it started (5.1 s).
- [x] Owner report "change password not working": the function works, but the form gave no reason for a disabled Save. Fixed after alpha.3 (not in that EXE); verify 63 tests and e2e access (9) pass.
- [ ] Not Run: separate v0.2.0 to v0.2.1 upgrade run to completion, LAN pairing check on alpha.3, clean PC, 4 GB PC, Android, paper printer, USB scanner, camera.
- Next, after owner review: rest of M03 — purchase orders with partial receipt (F07, T04), then discount, freight, bonus and GST split on receipts (F08, F22), dealer statement (F19).

## Mobile trial — M03/F08/F09/F19 (alpha.2)
- [x] Direct receipt code: existing active supplier and variant, accepted whole-piece quantity, final unit invoice cost, original invoice number/date, immutable purchase snapshots, batch provenance, atomic stock/balance/movement and balanced gross inventory/payable posting; search and permission-safe stock view.
- [x] Retry with same request returns existing receipt; changed payload or duplicate normalized invoice per supplier is rejected. Conservative duplicate invoice restriction includes subsequent years until authorized review is implemented.
- [x] UI: Stock navigation, Inventory and admin-only Purchase tabs, searchable inputs, receipt history/detail, responsive layout. No profit tab or dealer/cost in stock payload.
- First CI run 52576104265: 63/63 unit/integration tests, lint and typecheck passed; actual purchase E2E passed. Desktop receipt total needed a fixed confirmation footer after reviewing screenshots; corrected and added mobile receipt draft/cancel screenshot test. Revalidate latest code commit.
- [x] Final code commit `8b052906537cd733a415ebdbf91462fe85ed82dc`: [CI run 52576564065](https://github.com/punitsinghthakur/Garment-Store-Development-Starter-V1.10/actions/runs/52576564065) succeeded (7/7 jobs: verify, core, UI, access, catalog, dealers, purchases). 63/63 tests, lint and typecheck passed. Purchase E2E passed: 10 × ₹500 and 5 × ₹600 = ₹8,000, both variant quantities and receipt detail verified; mobile-width receipt draft/cancel passed. Seven actual Electron screenshots in [Purchase-Stock-UI-Screenshots](https://github.com/punitsinghthakur/Garment-Store-Development-Starter-V1.10/actions/runs/52576564065/artifacts/18168461155); reviewed desktop/mobile-width receipt layout with visible confirmation footer. Screenshots remain in the Actions artifact rather than being committed to the public repository (privacy review).
- [x] [Windows installer run 52576564107](https://github.com/punitsinghthakur/Garment-Store-Development-Starter-V1.10/actions/runs/52576564107) succeeded. [Installer artifact](https://github.com/punitsinghthakur/Garment-Store-Development-Starter-V1.10/actions/runs/52576564107/artifacts/18166958515) (110,308,572 bytes ZIP, expires 2027-01-05 UTC). `GarmentStorePOC-Setup-0.3.0-alpha.2-x64.exe`, SHA256 `839bce7d01b887a0fc1daa0ce299fda2247cfae8576d38de96b5e740da92bc83`. Unsigned x64 one-click NSIS installer; packaging only, not an installation test.
- [ ] Real Windows PC installation/upgrade, physical Android, LAN, camera/scanner and paper printer: Not Run. Two mobile development trials completed; next gate is owner review and PC sample-data testing before further versions. Do not use real store data (backup encryption/compliance incomplete).
- Scope limit: direct fully accepted invoice only. Enter final actual amount per piece; all amount posted to inventory and supplier payable (no ITC assessment, GST split, freight, discount, bonus, attachment, payments or PO). No production compliance claim. F07, remaining F08/F09/F19/F22, adjustment/returns, daily alerts, full journal and weighted-average sale costing are future work. Do not use for real store accounting before completion and review.

## Previous trial — M03/F06 (alpha.1)
- [x] Dealer master fields, server authorization (owner/admin + purchase permission), migration 6, validation, search, archive/restore, audit and shared UI code.
- [x] Add integration and Electron desktop/phone-width tests and screenshot artifact workflow.
- [x] Trial code commit 097def5e48cb3646cb5d3f42788e5c5dbc9a3562: CI run [52543474521](https://github.com/punitsinghthakur/Garment-Store-Development-Starter-V1.10/actions/runs/52543474521) success; 6/6 jobs (verify, desktop, access, catalog, UI, dealers). 60/60 tests, typecheck and lint passed. Dealer E2E created, searched and edited actual records in Electron, verified 390px no-overflow. Four actual screenshots inspected and retained in `docs/screenshots/v0.3.0-alpha.1/`. UI artifact 18154751228.
- [x] Windows installer run [52543474484](https://github.com/punitsinghthakur/Garment-Store-Development-Starter-V1.10/actions/runs/52543474484) success; artifact 18154406659 (110,303,748 bytes), `GarmentStorePOC-Setup-0.3.0-alpha.1-x64.exe`, SHA256 `65da5ecdce94652915d50df313b2bd8f913f824ef141f57f0a14265217863b45`. Unsigned build, not a distribution release. No actual installation performed on the user's PC.
- Trial review: mobile development → GitHub branch → real Windows runner tests → screenshots → packaged EXE demonstrated; proceed on owner approval. Evidence-only commit intentionally skips duplicate CI.
- First run 52543062267: 60/60 tests and lint passed; typecheck failed on Typography prop and dealer E2E failed on resize overflow assertion. Corrected styling and wait for responsive shell; rerun successful as above.
- [ ] Install and test on real Windows PC: Not Run. Native Android build, LAN device, camera, thermal printer: Not Run.
- [ ] Remaining F06: bank/UPI/docs, product/purchase mapping, rate history; purchase/balance/payment/return milestones not implemented. Barcode dealer reveal separately requires PIN (future feature); no supplier data is added to scan response.

## M00 POC checklist
- [x] Toolchain pinned, ADR 0001 recorded.
- [x] Shared React shell, bundled Electron, local NestJS process.
- [x] Persistent SQLite sample record, migrations, data outside the install folder.
- [x] Offline NSIS installer: install, start, upgrade with migration, uninstall keeps data (developer PC).
- [ ] Clean Windows PC with internet disconnected: **Not Run**, needs such a PC.
- [ ] Android: source written, **never compiled**; deferred by the owner. Pairing, pinning, mDNS and reconnect were tested with a simulated client on the same PC only.
- [ ] Physical Android with router WAN off: **Not Run**, deferred.
- [ ] Barcode and printing: decoding, print relay, failure and retry tested with PDF output. Paper, camera and USB scanner: **Not Run**, no hardware.
- [x] Backup, restore, rollback and migration recovery with sample data.
- [ ] Baseline: 8 GB PC measured (below). 4 GB PC: **Not Run**.

Manual steps for the open items: `tests/hardware/M00_MANUAL_TESTS.md`.

## Handoff template (append after each task)
Date:
Agent/tool:
Milestone / branch / commit:
Feature IDs:
Files modified:
Decisions and deviations:
Test commands and actual results:
Physical/manual tests Not Run or failed:
Artifacts:
Remaining blockers:
Next smallest task:

## Gate rules
Planned → In Progress → Implemented → Tested → Released. A blocked or untested feature does not progress automatically. For release, all mandatory feature acceptance tests must pass, including real hardware where applicable. Update registry statuses with evidence references. Keep future enhancements visible instead of removing them.

## Handoff log

### 2026-12-29 — M00, Claude Code
Milestone / branch: M00 / `m00-poc` (tag `v0.0.1`)
Feature IDs: F25 F26 F29 F30 (POC level), F32
Decisions and deviations: ADR 0001 (SQL migrations instead of Prisma, native pinning on Android, polling instead of Socket.IO)
Test commands and actual results:
- `npm run verify`: typecheck, lint, 26 tests, all pass
- `npm run e2e -- --lan`: 17 checks pass (run before the last start-up window change)
- `npm run e2e:installer`: all pass on the final installer, including 12 app checks
- Measured on i3-7020U, 8 GB, hard disk: installed app Live in 5.9 s; lookup median 8 ms, p95 14 ms; save median 10 ms; working set about 506 MB for all processes

Not Run: clean PC, 4 GB PC, real Android, router WAN off, paper printer, USB scanner, camera
Artifacts: `artifacts/v0.0.1/` (git-ignored), SHA-256 7ff23374b09817486ba2637b866bd506485da988078e949402e25d0816294c50

### 2026-12-29 — M01, Claude Code
Milestone / branch: M01 / `m01-store-auth` (tag `v0.1.0`)
Feature IDs: F01 F02 F21 (privacy settings only) F29 F32
Decisions and deviations: ADR 0002. The owner approved starting before the M00 Android gate, and the owner recovery code.
Test commands and actual results:
- `npm run verify`: typecheck, lint, 40 tests, all pass
- `npm run e2e -- --lan`: 18 checks pass (phone simulated on the same PC)
- `npm run e2e:access`: 8 checks pass
- `npm run e2e:installer`: all pass; real v0.0.1 upgraded to v0.1.0 with its data kept, then uninstalled
- Measured on i3-7020U, 8 GB, installed app: first screen 6.3 s; lookup median 12 ms, p95 65 ms; save median 13 ms; working set about 479 MB

Not Run: CI workflow (runs only after a push), clean PC, 4 GB PC, Android (Java source changed, still never compiled), paper printer, USB scanner, camera
Artifacts: `artifacts/v0.1.0/` (git-ignored), SHA-256 1164d111c92aea7510502a0ca853f926d65b31e8cc0181bfcf49e2165e173e29
Remaining blockers: backups are not encrypted (M10), so no real shop data yet
Next smallest task: owner review of M01, then M02 products and variants (F03 F04 F05 F11)

### 2026-12-29 — M02, Claude Code
Milestone / branch: M02 / `m02-catalog` (tag `v0.2.0`)
Feature IDs: F03 F04 F05 F11 F30 F32
Decisions and deviations: ADR 0003. The owner asked for installers built by GitHub; workflow `installer.yml` added.
Test commands and actual results:
- `npm run verify`: typecheck, lint, 52 tests, all pass
- `npm run e2e -- --lan`: 19 checks pass (phone simulated on the same PC)
- `npm run e2e:access`: 8 checks pass; `npm run e2e:catalog`: 7 checks pass
- `npm run e2e:installer`: all pass; real v0.1.0 upgraded to v0.2.0 with its data and sign-in kept, then uninstalled
- Measured on i3-7020U, 8 GB: installed app first screen 6.1 s, scan of a sample median 10 ms, working set about 517 MB. With 5,000 variants (development build): CSV check 2.5 s, import 2.0 s, product search median 19 ms, barcode median 8 ms

GitHub CI: failed on the M01 and M02 pushes at `npm ci`, before any test, because 26 optional packages were missing from the lock file. Lock file completed. On commit 514e1a9 all four CI jobs pass (run 52509800089) and the installer workflow builds the EXE in 3 min (run 52509800191). The EXE built by GitHub has not been installed and tested.
Not Run: a separate test that the price window resets when someone else changes the price; clean PC, 4 GB PC, Android, paper printer, USB scanner, camera
Artifacts: `artifacts/v0.2.0/` (git-ignored), SHA-256 b6699efa66488e78aaa1c8f9d0ae04c08c6c2e868585cd3b5bcda1f0703c0af7
Remaining blockers: backups are not encrypted (M10), so no real shop data yet. The GitHub repository became public on 2026-12-29.
Next smallest task: owner review of M02, then M03 dealers, purchases and stock (F06 F07 F08 F09 F19 F22)

### 2026-12-29 — Roadmap V1.11 / UI planning (Codex)
Branch: m02-catalog; Feature F33 and milestone M02.1 (v0.2.1 planned). Owner requested a more attractive professional lightweight desktop/mobile UI. Added design tokens, theme, reusable screens, acceptance gates and resume instructions. Latest pre-change commit 514e1a98485c578440017bec875cbe8069e7dcca: CI and Windows installer workflows both completed successfully on GitHub (observed, not rerun). Documentation-only update; no UI implementation, source change, new tests or device tests performed. Next: review M02 evidence and implement M02.1 before M03; preserve all existing functionality and deferred hardware gates.
