# Garment Store Management System
## Master Development Specification V1.14 — Local-First Desktop & Mobile, Professional UI Edition

**Baseline:** 29 December 2026 | **Status:** Includes the approved UI upgrade and 30 December 2026 Windows repair requirement. See PROJECT_STATUS.md for actual implementation progress.
**Purpose:** A complete, installable retail management system for small Indian garment stores, with no mandatory cloud expenditure and no technical setup required by the shopkeeper. This specification is the source of truth for Codex, Claude Code and human developers. English is used for technical precision; the application supports Hindi and English.

> V1.14 is the **documentation version**, independent of application release numbers. V1.10 to V1.13 are preserved in Git history. App development began at M00; continue from the latest verified milestone as recorded in PROJECT_STATUS.md. Preserve this baseline and all future revisions.

## 1. Final scope and decisions

### Non-negotiable
- Local-first, Windows desktop EXE plus Android APK; one responsive React frontend and one authoritative local SQLite database on the shop PC.
- No required cloud backend, hosted database, paid AI API, public domain, internet login, recurring hosting fee, or internet activation. No mandatory telemetry. No deployment to public hosting or public GitHub without explicit approval.
- One self-contained offline installer: bundle the runtime, server, UI, native SQLite dependencies and migrations. A nontechnical shopkeeper installs via double-click; no separate Node, PostgreSQL, Docker, terminal or browser process to start. Desktop shortcut launches application.
- Desktop and mobile can both bill, scan, print and update the same stock/sales/dashboard on an accessible shop LAN, even with no internet. Separate read-only mobile snapshot mode works anywhere.
- Garment variations (size, colour, etc.) and purchase batch/piece provenance are first-class data. Actual selling price is negotiable per sale.
- Dealer profile, GST, purchases, payments, outstanding, purchase returns, logistics, refund/replacement/credit and daily reminders are core.
- Profit has **no separate tab**, defaults OFF; internal accounting continues. All data exposure is role- and setting-controlled.
- Scan result dealer details visible only to Owner/Admin, default collapsed and locked behind a separate four-digit PIN every time they are opened. Do not display confidential details before server-side authorization.
- User owns all store data: full recoverable encrypted archive; complete relational CSV bundle; individual CSV import/export; portable read-only Android viewer; no automatic external upload.
- Preserve requirements, old releases, migrations, test results and changelog. AI tool independent; Codex and Claude Code can hand off safely.

### Deliberate scope decisions
Initial production = single shop, Windows x64 and Android. Future branch/multi-shop, iOS, standalone web/PWA and licensing are deferred, never cloud requirements. Desktop can connect via Ethernet while Android uses the same routable LAN. Outside this LAN or while PC is asleep/off/server stopped, no live operations or live new notifications; snapshot data is labelled with its age. Mobile offline sales/stock mutations are explicitly **not supported** in baseline (no second writable database). Do not implement automatic remote access/port forwarding. Existing printer models, Windows versions, minimum Android version and tax rules must be validated in M00/M01 and before release. An installer can require Windows approval/firewall permission or existing printer drivers; do not promise bypass.

## 2. User journey and navigation

1. Install EXE offline → create/open store → owner password, separate dealer PIN, optional GST/profile, financial year, invoice sequence, language, opening stock/balances and backup location.
2. Set categories, brands, sizes, colours, products and SKU variants; import opening data with preview.
3. Register dealer → optional purchase order → receive goods/enter original supplier invoice → accepted quantity adds stock; attach invoice/photo; establish payable and initial payment.
4. Generate branded barcode labels after purchase; print on label printer or A4 sheet. Configure stock minimum/critical/target thresholds by variant.
5. Desktop or Android POS scan/search → cart → actual selling rate and discount → tax/rounding → payment → confirm once → stock/ledger/dashboard update → print/PDF.
6. Customer returns/exchanges and dealer claims track original transactions; returned item is inspected and settled correctly.
7. Daily closing: review stock alerts, due payments, pending returns, cash and reports; generate backup and optional mobile snapshot.
8. Pair Android by QR with owner approval, authenticate and access role-specific live data; import authorized CSV bundle for read-only access outside the shop.

**Desktop:** left nav Dashboard, Sales/POS, Products, Purchases, Inventory, Dealers, Returns, Customers, Payments, Expenses, Reports, Settings/Backup; global search and alerts; keyboard and barcode focus. **Android:** bottom navigation Home, Stock, POS, Reports, More; compact searchable lists, touch-friendly cart and scanner; offline/live badge, last snapshot timestamp. Both support Hindi/English, accessible labels, loading, empty, error and disconnected states. No Profit tab; optional cards/report subsections only.

## 3. Architecture and chosen stack

| Layer | Decision |
|---|---|
| Shared UI | React, TypeScript, Vite, MUI, responsive CSS, React Router |
| State/forms | TanStack Query, Zustand for local UI state, React Hook Form, Zod |
| Desktop | Electron with minimal privileged preload; NSIS installer via electron-builder |
| Backend | NestJS modular monolith, REST /api/v1, OpenAPI; worker/background process packaged with app |
| Database | SQLite, Prisma where compatible with bundled driver/runtime; validate migrations and native packaging in POC |
| Mobile | Capacitor Android using same React UI and native adapters for camera, notifications, files, secure storage and printing |
| Live update | Socket.IO authenticated events after committed transaction; refetch affected queries on reconnect |
| LAN | mDNS discovery, time-limited QR pairing, manual address fallback, private-network firewall and authenticated encrypted connection |
| Files | Local managed attachments, logs, backup archives; Android app-private encrypted snapshot storage |
| Printing | Desktop system printer adapter/print queue; optional compatible Android Bluetooth/network native adapters; PDF exports |
| Testing | Vitest, Jest, Supertest, Playwright; Windows clean VM and physical Android/printer tests |
| Build | npm workspaces, lockfile, version-pinned dependencies, reproducible builds; optional CI for lint/tests/build |

Flow: React UI in Electron ⇄ local API worker ⇄ SQLite + document storage. Android React/Capacitor ⇄ same API over local network. Android imported snapshot has isolated read-only storage. All writes use the server; never share SQLite over SMB or network filesystem. Desktop browser is only a development convenience or optional LAN client with equivalent security. Server starts automatically when software launches, supports tray/background and configurable auto-start; ensure single server instance, lock DB, check health before UI ready, graceful stop and restart. If supporting window closed / Windows login-independent service, explicitly implement and test it; tray process alone is not a Windows service.

### Suggested source structure
```text
apps/frontend/src/{app,components,features,layouts,hooks,services,platform,i18n}
apps/frontend/android/
apps/desktop/{main,preload,installer,resources}
apps/backend/src/{auth,stores,users,catalog,pricing,inventory,purchase,suppliers,sales,
  returns,payments,accounting,tax,reports,alerts,devices,printing,backup,import-export}
apps/backend/prisma/{schema.prisma,migrations,seed}
packages/{contracts,domain,validation,config}
docs/{MASTER_ROADMAP.md,FEATURE_REGISTRY.md,PROJECT_STATUS.md,CHANGELOG.md}
tests/{unit,integration,e2e,fixtures,hardware}
scripts/{build,package,verify,backup}
AGENTS.md
CLAUDE.md
README.md
```
Shared domain functions are pure; server authority validates requests and computes stock, tax and payable totals independently of the client. UI adapters implement interfaces for scanner, printing, files, secure storage, network discovery and snapshots; no platform checks scattered through modules. Avoid microservices, Redis and cloud services for MVP; add only with justified measured need.

## 4. Feature registry and acceptance criteria

IDs are permanent; features are Planned unless recorded otherwise in PROJECT_STATUS. Add or amend IDs instead of deleting scope. Detailed edge cases follow this registry.

| ID | Module / scope | Acceptance summary |
|---|---|---|
| F01 | Store setup, logo, address, contact, registration/GST, business type, FY, currency INR, language, invoice/printer settings, opening balances and stock | First-run wizard works offline; owner can edit authorized settings |
| F02 | Users, roles Owner/Admin/Manager/Cashier/Accountant/Staff, configurable permissions, access logs; attendance, salary and staff performance (advanced) | Cashier can bill but cannot read dealer trace or hidden costs |
| F03 | Product/category/subcategory/brand, gender, fabric, design, season, unit, photo, HSN, tax, active status | Create/search/filter/archive without deleting historical references |
| F04 | Variant matrix and custom size/colour, SKU, barcode, variant-level price and stock | Blue L and Black XL counted independently |
| F05 | Purchase cost, MRP, default discounted rate, optional floor, actual rate per line, temporary/permanent, wholesale/seasonal/bulk pricing, history | Default 800 can be billed at 700/900 within policy, old bill unchanged |
| F06 | Dealer profile: company/name/contact/phone/WhatsApp/email/address, GSTIN/PAN/registration, optional bank/UPI/documents, credit limit/terms, product mapping and rate history | Dealer page contains purchases/payments/returns, with restricted fields |
| F07 | PO draft/sent/confirmed/partial/full/cancelled, due date, supplier rates, printable/shareable order | Order 100, receive 70, remaining 30; order alone adds no stock |
| F08 | Purchase and receipt, invoice number/date, accepted qty, cost, discounts, freight, tax, bonus qty, attachment, due/paid amounts | Confirming receipt once increases stock once and posts linked payable correctly |
| F09 | Inventory current quantities, immutable movements, cost, batch, sellable/reserved/quarantine/damaged/return-in-transit/missing; physical count, adjustments, dead stock | Reconcile balance with movements; no negative stock by default |
| F10 | Custom min/critical/target per product/variant, category defaults, bulk rules, daily mobile alerts, immediate threshold crossing, history/snooze, reorder draft | < minimum triggers; zero distinct; replenishment resolves and stops reminders |
| F11 | Barcode generate/import/map, scan desktop USB/mobile camera, variant/piece identifiers | Correct variant always resolved; unique internal code; unknown code has safe workflow |
| F12 | Branded price label designer: store name/logo, product, size/colour, MRP, discounted selling price, optional % off, configurable layout/size/fonts/contact, saved templates, bulk/reprint, thermal/A4/PDF | Real machine-readable label; scan after print returns identifier; no cost/dealer/profit encoded |
| F13 | Desktop/mobile POS: scan/search, multiple items, edit quantity and price, item/bill discounts, draft/hold/resume, wholesale/walk-in, split cash/UPI/card/credit, confirmation, cancellation reversal | Simultaneous billing cannot oversell; actual prices and payments saved once |
| F14 | Billing/invoices: 58/80mm, USB system printer, compatible BT/LAN, A4 PDF, receipt branding, tax breakdown, reprint, optional WhatsApp/email via user action | Mobile sends print job to desktop printer; failure does not cause second sale |
| F15 | Customer optional for walk-in, contacts, purchase history, credit limit/outstanding, ledger, refunds, loyalty future | Credit requires identified customer; payment allocations reconcile |
| F16 | Customer returns/exchange, full/partial, original invoice/quantity validation, inspection, damaged vs sellable, price difference, store credit/refund | Return restores only sellable qty; exchange linked to new sale and adjustment |
| F17 | Dealer purchase returns/claims: original receipt/batch, reason, qty, photos, transport/acknowledgement, statuses, rejection/dispute, settlement, refund/replacement/credit/mixed | Return reservation removes availability, dispatch removes physical stock, replacement receipt adds once |
| F18 | Dealer/customer payments, full/partial/advance/credit, allocations, proof/reference, due dates, overdues | Pay 20k on 65k outstanding → 45k; excess classified advance, not negative payable |
| F19 | Digital ledgers from authoritative journals, opening and running balances, statements/PDF/CSV | Balance and individual invoices reconcile; no parallel mutable ledger source |
| F20 | Expenses and cash sessions: categories, rent/salary/electricity/transport/packaging, cash in/out, bank transfers, closing and variance | Costs not double counted; reconcile cash drawer |
| F21 | Accounting balanced journals, cost of goods, optional profit visibility and privacy | Gross/net reports only if enabled AND granted; never on customer receipts |
| F22 | GST/non-GST policy, HSN, tax rate effective dates, inclusive/exclusive, tax components, notes, eligible ITC review | Configured tax cases reconcile to invoices; accountant verifies actual compliance |
| F23 | Reports/analytics: sales, purchase, stock by variant, valuation, best/slow sellers, outstanding, return/quality, expenses/cash, GST, employee/audit, optional profit | Filters, permissions, totals and authorized PDF/CSV/Excel-compatible exports match data |
| F24 | Local notification center: stock, payments, dealer claim/refund/replacement, customer due, daily sales, optional profit | Daily reminder until resolved; deduplicated, local time settings, no cloud push dependence |
| F25 | LAN access and Android live operations, QR pairing, discovery/manual fallback, real-time dashboard update | Works with router internet unplugged; after disconnect cannot write |
| F26 | Full backup/restore, CSV all-records bundle/individual import-export, encrypted mobile snapshot viewer, auto/manual retention and external drive | Restore on clean PC; import valid archive and view read-only without desktop/network |
| F27 | Admin-only barcode trace: dealer contact/GST/address, invoice/batch, original rate and quantities, payments/outstanding/returns; contact, profile, reorder and return actions | Variant shows matching batches, piece shows exact receipt; hide from employees |
| F28 | Admin-only dealer dropdown collapsed, lazy fetch and separate 4-digit PIN each opening/new scan | Wrong PIN fails; close/rescan relocks; unauthenticated direct endpoint fails |
| F29 | Security: local login, permission matrix, encryption, device lifecycle, audit, no public ports/telemetry | Access revocation works; nonadmin cannot obtain protected data via APIs or exports |
| F30 | Offline self-contained one-click EXE and Android APK, automatic DB init, launch, shortcut, offline update and migration backup | Clean Windows with no Node/Docker/internet installs and runs |
| F31 | Future multi-branch, transfer, consolidated dashboard, iOS, optional one-time licensing / commercial distribution | Deferred; no SaaS or cloud prerequisite |
| F32 | AI-independent maintenance, versioned documentation/release, status/test evidence | Codex/Claude handoff reads same spec and continues correct milestone |
| F33 | Professional lightweight, branded, responsive and accessible UI design system: centralized MUI theme, light/dark/system, navigation, reusable components, modern dashboard and catalog, consistent future screens | M02.1 UI acceptance T26–T30; actual screenshots, accurate data and permission-preserving regression |
| F34 | Offline Windows repair by rerunning the same Setup.exe under the original account | No manual uninstall. Restore missing or damaged program files and keep shop data, accounts, backups and shortcut. Database corruption requires separate recovery. |
| F35 | Photo gallery of products, including sold-out and archived ones. A photo opens the product facts, stock per size, and the dealers it was bought from | An item sold out long ago is found by its photo. Dealer, invoice and purchase rate need owner/admin and the PIN each time |

## 5. Domain rules and transaction invariants

### Stock and provenance
- Each sellable SKU uniquely identifies a variant within the store; product master never stores aggregate stock as authority. Maintain stock movement ledger plus transactionally updated current balance and reconciliation query; count integer pieces. Physical stock includes available + reserved + quarantined/damaged while onsite; dispatched stock is not physical; sold is historical quantity. Do not double subtract when reserving then dispatching.
- Batch row links receipt line, dealer, original invoice, source quantity, accepted date/cost and remaining units. Default label = variant-wide Code 128 or equivalent validated real barcode. Optional batch code; piece-wise code uniquely maps to one physical garment and exact purchase batch. Generic variant barcode cannot prove exact dealer if mixed sources; show eligible batches, require Admin to choose verified batch for supplier return. Record batch allocation on sale (deterministic FIFO allocation for provenance) separately from weighted-average financial costing; exact piece allocations override FIFO for that physical piece. Do not claim exact physical provenance without exact code or verified selection.
- On receive: only accepted goods to sellable or inspected quarantine; partial receipts independently unique. Duplicate invoice/receipt checks; allow explicit authorized review of legitimate supplier duplicates. Purchase order does not change stock. Receipt and invoice may be distinct, post inventory on receipt and payable once on invoice, not twice.
- On sale confirm: lock/serial transaction verifies available quantity, stock limits, permission, price, tax, payment; allocates batch/piece, decrements stock, writes invoice, payments/journals and outbox together or rolls back. Reject negative balances. Unique request ID per store/device; retried request returns existing committed sale. Use server-issued invoice sequence, FY + unique sequence/approved prefix. Client cannot assign final invoice number.
- Opening stock, counts, damage, adjustments, reversal and transfer all produce auditable movements and cost entries. Do not edit/delete confirmed ledger/invoice lines; void via linked reversal with reason, author and time. Old documents preserve snapshot names/SKU/rates/taxes. Use explicit return quantity maximum = originally sold/received less prior valid returns.

### Price and labels
Store purchase cost, genuine MRP, suggested discounted selling price, optional minimum, and actual sale line price separately. Reprice current cart only by default; permanent change is separate permission/action and audited. MRP/consumer rules apply where relevant; never increase a price beyond lawful MRP or misrepresent a discount; printed MRP/offered price should match valid commercial policy. Support item and bill discounts, allocate bill discount deterministically to lines; no negative total. Under-floor or under-cost sale triggers appropriate authorization/warning without disclosing cost to cashier. Acceptance happens in the bill itself, without editing the product: price.manage for under-floor, owner/admin for under-cost, always audited. Same SKU may have two cart lines with different actual prices. Purchase prices can change by batch; no historical rewrite.
Label templates include shop name/logo, identifier/human-readable text, product/brand, size/color, MRP, discounted price, optional % and contact/address; configurable dimensions (e.g. 40x25/50x30/50x50 mm), types and field placement. Validate legal required declarations before disabling fields. Save template, preview, select qty, bulk print by received stock, reprint with audit. Barcode contains identifier only, not private supplier or price; repricing does not change barcode but price label needs reprint. Existing manufacturer code mapping must be unambiguous.

### Dealer returns lifecycle
Separate physical state and financial settlement state, support quantities per line:
DRAFT → REQUESTED → APPROVED/RESERVED → DISPATCHED → RECEIVED → ACCEPTED/PARTIAL/REJECTED/DISPUTED → SETTLEMENT_PENDING → CLOSED (or CANCELLED where allowed). Keep timestamp, actor, reasons, quantities and documents for each transition. Admin can reserve defective goods immediately out of sellable stock; dispatch removes reservation and onsite stock. Rejected items re-enter only on physical receipt and inspection. Link original purchase, batch and supplier; cannot return more than owned eligible qty. Credit/refund only with accepted amount and matching approved documents; track pending claims without prematurely reducing payable. Settlement may be partial/multiple: cash/bank refund, payable adjustment, future credit, replacement or combination. Separate accepted value, tax adjustment, settled and unresolved totals; prohibit settling same value twice. Replacement receipt records correct quantity, batch, cost/tax treatment and movement without duplicate payable. Audited disputes, cancellation, deadlines and pending reminders. Dealer performance: defect/return rate, accepted/rejected, settlement duration and effective purchase cost (freight/tax treatment included).

### Accounting and taxes
Use integer paise for posted INR monetary values; use exact decimal/rational quantities for fractional unit costing/tax percentages as needed, defined rounding at line/invoice, not floating point. Balanced journal entries with linked source IDs, account type, counterparty/branch (future), dates, debits and credits. Purchase/receipt, settlement, sale, COGS, payment, return, expense, cash transfer and adjustments have distinct posting rules. Use perpetual weighted-average cost for initial financial valuation; snapshot COGS on sale, restore original linked cost on eligible return, compute actual net sales minus COGS for gross profit; net subtract eligible expenses. Reconcile inventory valuation, tax, receivables, payables and cash. Never treat supplier payment as expense or gross sales as profit. Validate landed cost/discount/freight/free items/tax credit treatment with accountant. Store rate effective dates, transaction snapshot, GST status, HSN, taxable/exempt amounts, CGST/SGST/IGST and credit/debit note links; do not hardcode current statutory rates or assert tax filing compliance. Record payment modes/amount/reference, not payment gateway collection. No automatic bank transfers. UPI QR/payment recording is local; actual external payment requires applicable connectivity and confirmation.

### Alerts
At stock = 0 mark Out of Stock; critical >0 and <= defined critical; low below min; normal at/above min (validate 0 <= critical < min <= target if configured). Alert active until resolved or acknowledged/snoozed per settings; snooze only suppresses reminders, not underlying issue. Configurable category default + variant overrides, immediate transition alert and deduplicated daily summary at user-defined shop timezone, optional weekly/twice daily. Replenishment to min closes episode; new episode after next crossing. Suggested order = max(0,target - available - expected open receipts), confirm manually. Payment reminders 7/3/0 days and overdue daily configurable; claims reminders until settled. Backend scheduler persisted jobs, catch up when PC restarts; no internet-based push. Android app fetches events while connected, scheduled local reminders from last authorized snapshot may be stale and must be labelled; background delivery subject to OS restrictions. Do not promise guaranteed live alerts when app killed/off LAN. Desktop notification center remains authoritative.

## 6. Dealer information and profit privacy

### Scan result
All authenticated authorized POS users see product name, barcode, size, colour, current sellable stock, MRP, suggested price and editable actual rate. Owner/Admin alone sees a header **Dealer Information** with closed/lock icon; employee/cashier/manager cannot see header or fetch protected details, even with other billing rights. Define Owner as administrative role; administrative permission is not implicitly granted by Manager.
- On expand: prompt for separate 4-digit numeric PIN (created by owner, no universal default); backend verifies secure salted slow hash, per-admin/device throttling + account-wide abuse limits, proposed 5 failures → 5-minute cooldown. PIN is supplemental to authenticated admin, not replacement login. Never put PIN in logs, QR, CSV, backup exports or client code.
- Successful check gives short-lived, user/device/store/scan-context-bound authorization for protected lazy fetch. Each dealer section may expand within this unlocked scan. Collapse, navigate away, app background, logout, timeout, new scan or revoked session relocks; discard protected UI/cache and grant. Every new opening/re-scan requires PIN again; server validates grant for protected endpoints, not just UI flags. Reset PIN with verified owner credentials locally. No OTP or internet.
- Show dealer name/contact/phone/WhatsApp/GST/address, purchase invoice/date, batch, original cost, purchased/sold/returned/available quantities, invoice payment status, dealer outstanding, return/refund/replacement reports; multiple provenance batches shown explicitly. Links to profile, original invoice, ledger, reorder, create dealer return, direct call/WhatsApp (external services optional, user-initiated, may need internet).
- Never disclose purchase cost or dealer data in public customer label/receipt, generic barcode, unauthorized exports, response payloads or logs. Other dealer screens remain role restricted. Dealer scan PIN protection must apply to mobile snapshots: only include trace payload in separately encrypted authorized owner snapshot if secure offline PIN verification, rate limits and explicit consent have been implemented/tested; otherwise exclude protected trace details from snapshots and show locked/unavailable outside LAN. Normal authorized dealer summary export is separate owner decision; plaintext CSV cannot enforce app permissions after export.

### Profit policy
No standalone navigation/tab. Master enabled=false. Independent settings dashboard=false, reports=true (effective only when master enabled), product=false, notifications=false; manager/employee grants=false. Effective authorization = enabled AND surface setting AND role grant. Cost permissions separate. Internal journals/COGS preserved always, never exposed merely because user is admin if master disabled. Backend filters profit and related cost fields; client, cached queries, report totals, export jobs, offline snapshots and notifications follow current authorization. On loss of access erase cached sensitive values and invalidate grants. Full owner-encrypted system recovery retains internal financial records but ordinary/viewer exports omit profit unless owner explicitly grants and selects it. Offline exports are snapshots and cannot be remotely revoked; warn user before export and use encryption. Customer-facing bill/label never contains cost or profit.

## 7. Data model (logical implementation contract)

Use stable UUID/ULID IDs for records and cross-file relations; store_id on tenant data and optional branch_id for future. Foreign keys ON, unique constraints, check constraints, migrations, timestamps and actor fields. SQLite resides in writable data directory outside installer. WAL/busy timeout and serialized/transactional writes; benchmark realistic load. Index filters (store/date/status/variant/dealer/invoice); preserve historical FKs. All tables below are logical; combine or normalize when justified in ADR without losing semantics.

| Entities | Key columns / relationships |
|---|---|
| stores, store_settings, branches | id, name, GST/profile, timezone, financial year, locale, currency, visibility, invoice config; branch deferred |
| users, roles, permissions, user_roles, sessions | identity, password_hash, role mapping, grant, session/device expiry/revoke; admin PIN hash independently |
| employees, attendance, salary_records | user/link, dates, amount, status, journals; advanced |
| products, categories, brands, sizes, colors, variants | product, hierarchy, SKU, size/color, HSN/tax code, status, photo; unique variant combination + SKU |
| price_lists, price_history, barcodes, label_templates | variant, MRP/default/floor, valid dates, actor; unique code/type, batch/piece link, template JSON dimensions |
| suppliers, supplier_contacts, supplier_bank_accounts, supplier_documents, supplier_products | dealer profile, GST/PAN/terms, credit limit, permissions, documents, product link |
| purchase_orders, po_items, purchase_receipts, receipt_items | supplier, variant, requested/received/accepted/rejected qty, dates/status, order line linkage |
| purchases, purchase_items | dealer invoice number/date, receipt link, tax, landed cost, total, paid/due derived, note attachment |
| purchase_batches, pieces | receipt item, dealer/purchase link, received and remaining qty, original unit cost; piece barcode and lifecycle |
| inventory_balances, stock_movements, stock_counts, stock_count_items | variant/batch/location, bucket, signed qty, source type/id, sequence, actor, reason; counts and adjustments |
| stock_rules, alert_episodes | scope, thresholds, frequency, active/resolved, last_sent, snooze |
| sales, sale_items, sale_batch_allocations, invoices, invoice_sequences | invoice ID/number, customer, client request ID, device, status, quantity, price snapshots, discounts, tax, cost snapshot, allocation |
| customers, customer_addresses | optional walk-in, contact/GST, credit policy; linked sales/payment balances |
| sales_returns, sales_return_items, exchanges | source sale/item, qty, disposition, original tax/cost, linked sale/refund, state |
| purchase_returns, purchase_return_items, return_status_history, return_shipments | receipt/batch/source, requested/reserved/dispatched/accepted/rejected qty, reason/proof/tracking, timestamps |
| return_settlements, return_replacements, return_disputes, return_documents, credit_notes/debit_notes | accepted amount, settlement types/amounts, payment/receipt allocation, tax document links, unresolved balance |
| payments, payment_allocations | direction, party, source invoice(s), amount, method/reference, date/proof, advance, status/idempotency |
| accounts, journal_entries, journal_lines | source/type, date, postings by account, debit/credit, party; derived supplier/customer ledger |
| tax_rates, tax_details | code, effective period, components, source transaction and taxable/tax amounts |
| expense_categories, expenses, cash_sessions, cash_movements | date, category, amount, cash account, opening/closing/expected/variance, source link |
| notifications, notification_rules, outbox_events | event type/ref, recipient, local schedule, dedup key, delivery/ack and history |
| paired_devices, pairing_requests, elevated_access, audit_logs | device fingerprint/id, expiry/revocation, pairing nonce hashed, scoped grants, actor/action/result |
| attachments, print_jobs, backup_logs, import_jobs | safe relative paths, checksum, MIME, source, job status/error, version and timestamps |
| stock_transfers, transfer_items | future branch dispatch, transit, receiving and adjustments |

Define row version (optimistic edit) for masters; idempotency keys for mutations; unique (store, invoice_number); never rely on client clock for ordering. Use UTF-8 and stable ISO dates. Store passwords/device secrets separate from ordinary export schema. Do not store plaintext secrets, unmasked bank data in logs, or arbitrary filesystem paths from clients.

## 8. API contracts and events

Prefix /api/v1. JSON DTOs validated server-side; paginated/filterable list routes, stable errors with request ID and safe message. Auth session scopes store and user; clients cannot grant own role or choose arbitrary store_id. Mutations require permissions and idempotency where financial or stock related. OpenAPI generated from DTOs; shared TypeScript contracts for client.

| Group | Key routes (illustrative design) |
|---|---|
| Auth/users/store | POST auth/login, refresh, logout; GET me; GET/PATCH store/settings; CRUD users/roles; PUT settings/profit; PUT auth/admin-pin (reauth) |
| Devices | POST pairing/request, approve, redeem; GET devices; DELETE devices/:id; GET health (minimal nonprivate) |
| Catalog/pricing | GET/POST products, PATCH products/:id; GET/POST variants; GET/PATCH pricing; GET price-history |
| Inventory | GET inventory, movements, batches; POST counts, confirm-adjustments; GET/PUT stock-rules; GET alerts |
| Dealers/purchases | CRUD suppliers; GET suppliers/:id/summary, invoices, ledger, product-rates; POST purchase-orders, receipts, purchases; POST .../:id/confirm; GET purchase-history |
| Sales | POST sales/drafts; POST sales/confirm; GET sales/:id; POST sales/:id/reverse; GET invoices/:id/pdf |
| Customers | GET/POST customers; PATCH customers/:id; GET customers/:id/ledger |
| Customer returns | POST sales-returns; POST sales-returns/:id/confirm; POST exchanges |
| Dealer claims | POST purchase-returns; POST .../:id/reserve, dispatch, receive, assess, settle, dispute, close; GET history and pending |
| Payments/accounts | POST payments; POST payment-allocations; GET ledgers; POST expenses, cash-sessions/open, cash-sessions/:id/close; GET journal and balances |
| Tax/reports | CRUD tax configuration; GET reports/{sales,stock,purchase,dealers,returns,cash,gst,profit}; export authorized reports |
| Barcode/labels | GET barcodes/:code (safe result); POST barcode generation/bulk; POST label-preview, print jobs; POST trace/unlock; GET barcodes/:code/trace (admin + scoped grant) |
| Print | GET printers; POST print-jobs(invoice/label ID + printer); GET print-jobs/:id; POST .../retry; no arbitrary raw commands from client |
| Notifications | GET notifications; PATCH read/snooze; PUT notification rules |
| Backup/import | POST backups/full, backups/csv, backup/restore (reauth, exclusive); POST imports/validate, imports/commit; GET jobs/:id; GET/POST snapshots |
| Employee/multi-branch | attendance/salary/branches/transfers (future-gated) |

Examples (values illustrative):
```json
{"requestId":"unique-client-id","items":[{"variantId":"shirt-blue-l","quantity":1,"actualUnitPricePaise":90000,"lineDiscountPaise":0}],"billDiscountPaise":0,"payments":[{"mode":"CASH","amountPaise":90000}],"customerId":null}
```
This sample assumes tax-inclusive final amount and no additional charge. Server resolves price policy/tax configuration, verifies payment totals, returns canonical totals, invoice ID/number and state. If stock unavailable, return conflict with updated availability. Do not trust submitted purchase cost, discount authority or total.
```json
{"returnId":"claim-id","type":"PAYABLE_ADJUSTMENT","amountPaise":200000,"acceptedLineIds":["line-id"],"reference":"credit-note-id","requestId":"unique-settlement-id"}
```
Validate actual approved amount remaining and note/tax requirements. Journal, allocation and claim update atomic.

Socket events inventory.changed, sale.confirmed, purchase.confirmed, payment.recorded, return.updated, alert.changed, settings.changed, session.revoked. Only send safe IDs/revision and event type to authorized rooms after commit; clients refetch DTOs; reconnect refetch and cursor/sequence to avoid stale state. No unrestricted broadcasts or confidential payloads. Events not the authoritative record.

## 9. Installation, connectivity and printing

### Installer and upgrades
- Package frontend build, runtime, compiled server, migrations, SQLite engine/native modules, icons/help, files and installer. Avoid Docker for end users. Use offline installer rather than online bootstrap.
- Choose stable per-machine data location with restricted ACLs (e.g. ProgramData/GarmentStore, or dedicated per-user AppData for single-account mode); never write DB inside Program Files/resources. Design secure shared access for background service if chosen.
- Initial launch checks storage, port availability, migration state and backend health, initializes DB atomically and runs setup wizard. Create shortcuts, optional auto-start and private firewall access rule only for configured application/port. Server bind loopback by default; enable LAN sharing explicitly in settings, scope to private trusted interfaces, no public firewall/network exposure. No separate console window.
- Upgrade: stop service and acquire DB lock, safe SQLite backup + files, verify version/signature/integrity, transactional migrations where possible, health check, recover from failure using pre-upgrade backup and compatible old binaries; preserve user data on uninstall by default and ask explicitly before removal. Signed release where affordable; communicate SmartScreen and admin/driver prompts, no security bypass. Test offline clean VM and offline update. Keep rollback/recovery instructions.
- PC stays awake and server active for live access. Configurable auto-start after reboot, health/tray status and diagnostics; no promise of operation on a powered-off machine.

### LAN pairing
1. In desktop Settings → Connect Device enable LAN and show QR with server identity, address/port, one-use nonce, expiry and trust fingerprint (not credentials). Require local admin approval.
2. Android joins same routable private LAN (router can lack internet), scans QR, verifies identity/trust fingerprint, requests pairing, owner approves, then user authenticates. Store secure device credentials via OS secure storage.
3. Discover via mDNS authenticated identity; reconnect after DHCP address changes; if discovery blocked use QR/manual address. Guest/client isolation, firewall, VPN and sleep may block connection; give Hindi/English diagnostic prompts. Never trust all certificates or use global cleartext bypass. Implement and verify local TLS/pinning and rotation/re-pair strategy, including native Android WebView restrictions, in POC; protect local browser fallback or restrict to loopback.
4. Live mode supports authorized inventory/purchase/POS/payments/returns, all writes on PC. If link drops, freeze confirm until reconnected; in-flight idempotent request can query status/retry safely, draft may persist without creating stock movement. Show stale/disconnected status. No hidden sync/replay of offline sales.
5. Revoked device/session loses live access; OS screen lock and app lock protect local snapshot; owner controls snapshot access separately.

### Printer and scanner adapters
MVP route: desktop USB/system-driver receipt printer selected in settings. Mobile confirms sale on API; server creates print job using persisted invoice ID; desktop adapter renders fixed receipt template and sends to selected installed printer. Retry/reprint same invoice, never reconfirm sale or deduct stock. Track queued/printing/accepted/failed/unknown (spool acceptance is not physical paper confirmation); duplicate/uncertain job warning + explicit reprint. Test 58mm and 80mm, A4, margins, Hindi glyphs, logo, tax lines, page break; printer driver prompts may be needed. Native BT/network ESC/POS compatible printer option after POC; don't claim all models. Camera scanning native offline library; keyboard wedge scanners desktop; scanner input focus, duplicate-detection/debounce, unknown barcode/manual search. Labels use true encoders and quiet zones; test physical scans at multiple sizes/dpi and batch qty.

## 10. Backup, import, snapshot and portability

Three formats:
1. **Full recovery archive (.zip or documented encrypted archive)**: consistent SQLite backup using supported online backup mechanism with integrity_check; managed product photos, invoice PDFs, supplier proofs, settings, migration version and manifest. Include internal journals/credentials required for recovery under strong owner-only encryption, no plaintext secret dumps. Restore must require owner authorization and archive passphrase; a new PC first runs recovery wizard and verifies ownership through recovery process. Reinitialize/revoke device sessions on restore rather than copy usable external tokens; verify admin PIN/login behavior.
2. **Complete CSV bundle (.zip)**: normalized UTF-8 CSVs for stores/settings (safe), categories, brands, sizes, colours, products, variants, prices, barcode/batches/pieces, inventory/movements/limits, dealers/contacts, POs/purchases/receipt/items, sales/items/allocations/invoices, customer/returns, supplier returns/status/settlement/replacements, payments/allocations, authorized ledgers, expenses/cash, tax and journal-derived records as permitted. IDs link records. No passwords, PIN hashes or device tokens. Owner exports complete authorized structured data; financial/private columns and sheets explicitly restricted, profit default excluded. A shareable/viewer CSV package is not a substitute for full recovery backup (binary assets/credentials/internal records may be missing).
3. **Individual CSV**: filtered business export / master-data opening stock import; templates with headers and examples, Excel-friendly UTF-8, standard quoting, invariant decimal/timestamps, formula-injection safe spreadsheet export (document escaping/unescaping/typed import). Protect exported data with optional encrypted bundle; plain CSV is readable by anyone holding it.

Manifest includes format/schema/export version, store UUID, time/timezone, source revision, scope, authorized column schema, row counts, SHA-256 hashes, currency, attachment list and compatibility. Encrypt sensitive archives with vetted authenticated encryption and strong passphrase KDF; no proprietary weak ZIP passwords. Validate safe archive paths, size limits, types, allowed headers, checksums, unique IDs/FKs, version and store mismatch. Reject corrupted/unsupported archive before modification. Import preview, mapping, duplicate policy (skip/replace/merge only supported master data), warnings/error file, rollback on failure. Never silently import arbitrary historical sales/ledgers into live DB; full restore is recovery pathway, controlled opening balance migration separately. Atomic staging and replacement after confirmed import; don't wipe live PC data on viewing mobile CSV.
- Android Live mode: same LAN; optional automatic authorized snapshot download at user-selected intervals or button while connected. Offline backup mode: import CSV ZIP via file picker/share/USB/local transfer, validate and build isolated encrypted local read-only SQLite store. Single CSV may be viewed as table with available context; not fabricated relational reports. Show backup timestamp, scope, freshness; no create/edit/bill/return/payment. New snapshot replace after validation; preserve prior until replacement success; allow user to delete imported data. Keep live and snapshot caches isolated.
- Schedule daily/weekly/monthly backups, user time/retention, local/external drive choice; catch up missed backup when service starts. Recommend separate removable/off-PC encrypted copy; same hard drive cannot protect disk failure. Fail visibly if no space or removable drive unavailable. Ensure backups remain unchanged on failed backup; rotate after success. Restore into staging, check integrity and counts, backup current data first, atomic swap while server stopped, rehearse on clean machine. Export/restore access audited. No cloud upload.
- Reports export PDF, CSV and Excel-compatible formats; authorized fields only. Password-protected snapshots especially for phone; inform user copied plain CSV cannot be revoked. Do not expose backup folder via LAN unauthenticated file endpoint.

## 11. Security and nonfunctional acceptance

- Default-deny API RBAC and ownership, admin PIN step-up, sensitive field filtering; never rely on hidden UI. Secure hashed passwords, session rotation/revocation, encrypted local communications, OS-protected credentials, rate limiting, keyboard/pointer accessibility. No fixed default admin/PIN.
- Electron sandbox/context isolation enabled, nodeIntegration disabled for renderer, narrow validated preload IPC, Content Security Policy, reject external navigation/unsafe URLs; backend and IPC enforce authorization. Parameterized queries; check upload filename, MIME, max size and safe managed storage, no arbitrary file access.
- Store locally with restricted ACLs; use encryption at rest for sensitive data where supported/validated, documented threat model (local administrator/malware/physical access not fully eliminated by app PIN). Encrypt backups and snapshots. Secrets excluded from logs and ordinary exports. Never use real customer data in fixtures or send it to AI tools.
- Target lightweight performance: test on 4GB and 8GB RAM Windows systems, realistic catalog (10k variants, 100k+ sale lines), multiple live POS clients. Establish recorded startup, scan, invoice latency budgets in M00 using representative hardware; lazy-load tables, paginate and index. Record measured values, not invented results.
- Backup integrity, crash/retry consistency, migration/rollback and restore tested. UI date/amount/quantity validation, no blank errors, translated help. Handle disk full, invalid attachment, rapid scans, printer failure, unplugged router, server restart, network loss mid-sale, revoked user/device. Cost/price values and tax rate rules historically stable.

## 12. Implementation roadmap and release gates

Document versions independent from app versions. Milestones below define order; do not skip POC. Each stable milestone tag and artifact is immutable; record exact versions and results. Dates depend on POC and available developer hours, not fixed promises.

| Milestone | App release target | Deliverables / IDs | Exit gate |
|---|---|---|---|
| M00 | v0.0.1 POC | F25 F30 F29: React shell + Electron bundled NestJS/SQLite, basic secure LAN/Android test, print relay spike, backups/migrations spike | One offline installer on clean PC, persistent sample row, real Android LAN connection with router WAN off, printed sample / documented hardware blocker |
| M01 | v0.1.0 | F01 F02 F21 F29 F32: store setup, auth/roles, independent privacy settings, database migrations, CI tests | Clean install and upgrade, roles/security tests |
| M02 | v0.2.0 | F03 F04 F05 F11: product/variant CRUD, prices, barcode identity, photo/import starter | Variant uniqueness, editable default, safe DTOs tested |
| M02.1 | v0.2.1 | F33: professional UI theme and shared layouts; current implemented screens restyled, future screens follow design system (§16) | T26–T30, actual screenshots, regression tests, offline Windows build; review before M03 |
| M03 | v0.3.0 | F06 F07 F08 F09 F19 F22: dealer/PO/receipts, batch stock and journal foundation | Partial receive, invoice payable, atomic stock and tests |
| M04 | v0.4.0 | F09 F10 F24: counts, adjustments, stock rules, persisted alerts | Stock reconciliation, trigger/resolve/reminder test |
| M05 | v0.5.0 | F13 F14 F15 F21 F22: POS, invoice, payments basics, actual price, history, printing MVP | 4-item sale, competing last piece, retries, cost/privacy, PDF/receipt |
| M06 | v0.6.0 | F11 F12 F27 F28: barcode label generator, variant/batch/piece, admin collapsed PIN trace | Printed labels scan, multi-dealer trace accurate, PIN/security tests |
| M07 | v0.7.0 | F16 F17 F18 F19: customer exchange and dealer returns, payments, allocation/settlement | Full/partial/rejected/replace/refund flows reconcile |
| M08 | v0.8.0 | F20 F21 F22 F23 F24: cash, expense, GST reviewed configuration, reports, optional profit | Balanced accounts, authorized exports/reports, accountant review gate |
| M09 | v0.9.0 | F25 F13 F14 F24 F29: full Android live POS, QR, discovery, notifications, print relay, disconnect handling | Real devices pair & bill; desktop/mobile same stock, no duplicate sale |
| M10 | v0.10.0 | F26 F29: automatic backups, full restore, CSVs, offline phone viewer, encryption | Clean PC restore, validate CSV corruption, outside-LAN offline read-only |
| M11 | v1.0.0-rc.1 | All mandatory IDs including F34/T31: installer/update, security/perf, Hindi/English, regression, supported printers; optional BT/Wi-Fi if validated | Physical UAT, clean upgrade/restore, signed/checksummed artifacts and documented limits |
| M12 | v1.0.0 | Single-store production release; EXE and APK, documentation, supported hardware list | No unresolved release-blocking issue; user approves deployment |
| M13 | v1.x | Advanced staff attendance/salary, loyalty, reorder analytics, wholesale/seasonal refinements, optional BT/LAN printer models; complete deferred features | Feature-specific automated + device tests |
| M14 | v2.x+ | F31 branch transfers/reports, optional iOS, commercial offline license packaging | Explicit user approval; keep local-first and preserve data compatibility |

M00 blockers (Windows packaging, LAN encrypted pairing, scanning/printing, SQLite bundled compatibility) must be surfaced before full implementation. Build in web/dev browser for speed but keep Electron package and Android adapter tested throughout; not a separate mobile frontend rewrite. Minimum complete usable store product requires M00–M12, including M02.1. Owner deferred M00 Android/hardware validation; do not treat deferred tests as passed. Features tagged advanced/future not silently dropped, record explicit deferral.

## 13. Regression and acceptance matrix

Mark Not Run until actually executed. Unit tests for money/tax, pricing, state transitions, stock alerts; integration for DB transactions, API auth, idempotency, reports; Playwright desktop/browser UI; physical-device manual test with evidence. Use synthetic records only.

| Test ID | Scenario / expected evidence |
|---|---|
| T01/F30 | Clean offline Windows installation, no Node/Docker/browser manual start; shortcut/health/setup, data survives restart |
| T02/F30,F26 | Install upgrade over working data; migrate, backup, forced failure recovery; no data loss; uninstall preserves data |
| T03/F03-F05 | Size/colour matrix; distinct variants; 800 default → 700 and 900 actual, different same-SKU lines, old rate intact |
| T04/F07-F09,F19 | PO 100, receive 70 then 30; each accepted line once; linked payable/payment; movement/balance/journal match |
| T05/F09,F13 | Stock 100 +50 -20 +3 -5 -2 =126 available (states checked); last-piece competing POS only one sale |
| T06/F13,F14 | Four items with custom rates/discount/tax, split payment; retry idempotent; printer offline then reprint, no double deduction |
| T07/F10,F24 | Min 10, critical 3; 10 normal/7 low/3 critical/0 out; once-per-day reminder, replenishment clears; PC restart catch-up |
| T08/F17 | 10 returned from 100 → 90 sellable, 10 reserved; dispatch onsite 90; accepted partial, rejection receipt inspection; no duplicate movements |
| T09/F17-F19 | Refund, credit, replacement and mixed partial settlement not exceeding allowed value; ledger/tax/stock reconcile |
| T10/F15-F16 | Customer partial/complete return, refund, exchange size, damaged return not sellable; over-return rejected |
| T11/F18-F19 | 65k payable, 20k payment →45k; excess to advance, allocation/reversal; customer credit and collection |
| T12/F21,F29 | Profit no tab and default hidden; grant and independent toggle per surface; employee direct API/CSV/PDF/notifications no private leak |
| T13/F11-F12 | Bulk barcode labels shop name/logo/MRP/discounted rate; A4 & label printer; actual physical scan at selected size; code remains after reprice |
| T14/F27-F28 | Employee no dealer header or endpoint; admin header collapsed; correct PIN unlock, wrong/multiple attempts throttled; collapse/rescan/navigation/logout re-lock; exact piece vs ambiguous variant correct |
| T15/F25,F29 | Pair via approved expiring QR, remembered identity, IP change/mDNS/manual fallback; unauthorized device blocked; encrypted LAN; router internet disconnected |
| T16/F25,F13-F14 | Android camera scan→mobile bill→PC printer→both dashboards latest; print failure recover; subnet/guest isolation or desktop sleep shows clear disconnect |
| T17/F25 | Lost network midway confirm: idempotent status recovery; no offline write; reconnect refetch and revoke access |
| T18/F26 | Full encrypted backup on external drive, scheduled missed catch-up, restore on clean PC, row counts/attachments/integrity exact, corrupt/wrong password reject |
| T19/F26,F29 | CSV bundle with relational IDs, duplicate/invalid headers/ZIP traversal rejected, formula injection handled, import preview and rollback; unauthorized private fields absent |
| T20/F26,F21 | Mobile import authorized snapshot, offline without desktop/router, date visible/read-only, new version atomically replaces; no profit leak, protected trace policy enforced |
| T21/F20-F23 | Cash opening/closing/variance, balanced journals, cost/tax rounding and returns; reports/export totals match source; tax verification documented |
| T22/F24 | Dealer overdue and replacement reminder until settlement; optional profit notifications OFF; Android background limitation clearly represented |
| T23/F29 | Security abuse tests: invalid role, direct access, cross-store object, arbitrary path/file, expired pairing/PIN grant, rate limit, secrets not logged, malicious IPC |
| T24/F30,F29 | 4/8GB machines, representative large catalog, concurrent clients; startup and invoice latency measured, disk-full/crash recovery |
| T25/F01,F02,F23 | Hindi/English, desktop/mobile responsive, keyboard scanner, settings/permissions, print preview and valid empty/error states |
| T26–T30/F33 | Professional UI design system and regression, screenshot, accessibility and offline build gates; detailed scenarios in §16 |
| T31/F34,F30,F26 | Damage app.asar on a disposable installed copy. Rerun the same offline Setup without a manual uninstall, verify restored program hash, retained database and backups, shortcut, old sign-in and saved data. Never initialize a replacement shop as a repair step. |

## 14. Developer operating rules and start instruction

- Read only relevant sections and current PROJECT_STATUS, registry and ADRs before editing. Use repository search and focused tests; avoid needless full repo scans, repeated huge logs, repeated screenshots or regenerating entire modules. Build/test locally; AI tokens used only for reasoning/code/log analysis, not for local execution itself.
- Choose one approved milestone and small task; inspect repo and local commands; create branch if appropriate; do not overwrite old releases/tags, user edits or data. No simultaneous agents editing same files; isolate authorized parallel work in branches with integration tests. No auto-publish, push, paid service, credentials, destructive DB migration or production activation without approval.
- Update tests alongside changes, run typecheck/lint/unit/integration and relevant e2e; report exact commands/results, failures and Not Run items. No fabricated test pass. Update docs/PROJECT_STATUS.md and CHANGELOG.md every task, feature IDs and decisions; preserve old spec revisions in history. An implemented feature is not automatically tested/released.
- For newly requested changes: write unique feature ID or amend original, append rationale, dependency, tests, milestone impact, bump document version; do not remove old behavior without explicit approval. Use identical AGENTS.md and CLAUDE.md core rules pointing to common docs.
- Resume from the latest verified branch and PROJECT_STATUS.md. M00 was the original POC; do not restart it. Current sequence is evidence review for M02 catalog → M02.1 professional UI (§16, v0.2.1) → review → M03. Keep deferred hardware tests visibly pending; do not mark unrun tests complete.

## 15. Documentation history and release artifacts

| Plan revision | Decision retained |
|---|---|
| V1.0 | Original complete garment retail roadmap (chat) |
| V1.1 | No Profit tab; owner-controlled default-OFF profit |
| V1.2 | Shared React frontend web-first/cross-platform direction |
| V1.3 | Local-only SQLite, Electron EXE, LAN Android, no cloud |
| V1.4 | Full backup and relational CSV, read-only mobile viewer |
| V1.5 | Android scanning, POS, printing and synchronized dashboards |
| V1.6 | Store-branded MRP/discounted price barcode labels |
| V1.7 | Admin-only dealer trace and purchase batch/piece mapping |
| V1.8 | Dealer dropdown default collapsed, lazy loading |
| V1.9 | Separate four-digit PIN each opening |
| V1.10 | Tool-independent Codex + Claude Code startup specification; cumulative source of truth |
| V1.11 | Owner-approved professional UI & UX design system, F33 and M02.1/v0.2.1 before M03; baseline preserved |
| V1.12 | Owner request 30 December 2026. F34 and T31 add same-version Windows repair to the M11 acceptance gate and M12 release checklist. |
| V1.13 | Owner request 31 December 2026. F35 adds a photo gallery for finding and buying again items that are sold out. |
| V1.14 | Owner request 1 January 2027. F05/F13: a price below the lowest price is accepted in the bill by an authorised seller. |

Release deliverables: versioned Windows offline Setup.exe, Android APK (optional AAB later), checksum and signature information, supported device/printer list; installation/update/restore guides for nontechnical owner; CSV templates, example data, backup/restore instructions, test evidence, changelog, known issues, source and migration history. No cloud or subscription required. This specification does not itself prove implementation or testing; refer to actual repository status and test evidence. V1.11 adds planned UI changes only; no UI code or installer is changed by this revision.

## 16. Professional UI & UX design system — F33 / M02.1 (v0.2.1)

**Owner requested 29 December 2026.** Implement after confirming the M02 catalog baseline and before starting M03. This is a planned frontend upgrade, not a completed feature or a mandate to rewrite the backend. Make the existing desktop and mobile screens attractive, consistent and fast for nontechnical small garment-shop users. The current M02 is functional but uses mostly default MUI styling, plain text navigation, a minimal Home card and ordinary tables/forms.

### Visual direction
- Original professional retail ERP look: calm dark teal sidebar, spacious off-white content, white surfaces, restrained borders/shadows, clear hierarchy, rounded 10–12px cards and accessible contrast. Primary teal for actions; amber for low stock/pending, red for out-of-stock/errors, green for success/connected. Never rely on colour alone.
- Theme tokens (light-mode starting palette): sidebar #142B35, selected sidebar #28494F, primary #137D61, page background #F3F5F9, card #FFFFFF, main text #172B35, secondary text #64748B, border #E2E8F0, warning #D97706. Create accessible, readable dark-mode equivalents; provide Light/Dark/System switch persisted locally. Choose a clean system/bundled font supporting Latin and Devanagari; keep typography, spacing, radii and icons consistent; no remote font/CDN requirement.
- Use compact but readable desktop layouts (keyboard/mouse) and larger touch targets for mobile. Desktop collapsible icon+label sidebar, store logo/name, contextual page title, local connection status, language switch, signed-in user menu and alerts when implemented. Mobile bottom navigation Home, Stock/Catalog, POS, Reports, More with icon+label and only available/authorized routes. Keep narrow layouts clean at 360px–430px, prevent unwanted horizontal overflow; tables become compact cards or intentional scroll where needed. Test common 1366×768 and 1920×1080 desktop sizes, narrow browser/Android layout and 125% Windows scaling.
- No decorative clutter, excessive gradients, busy motion, or heavy effects. Maintain fast startup and rendering on 4/8 GB machines; avoid huge assets; paginated/lazy data, virtualize only when measured/needed. All visual assets/icons licensed and bundled locally. Use existing React/MUI component approach, a centralized theme provider, reusable layouts, components, design tokens and consistent i18n; prefer dependency-light locally bundled icons. No cloud or paid API.

### UX screen requirements
- **Login, setup and recovery:** polished brand header, clear labels, compact centered form, sensible validation, password visibility where appropriate, keyboard submit and focus, bilingual instructions; preserve existing setup/recovery workflow and all security behavior.
- **Dashboard:** genuine store profile and local status, compact quick actions, useful summary cards (today's sales, bills, purchases, available stock, low/out-of-stock count, dealer outstanding, pending returns), recent invoices and weekly/monthly sales chart once the appropriate modules/data exist. M02.1 must not fabricate revenue/stock/return numbers or include nonfunctional actions. For not-yet-built modules omit or clearly mark unavailable; show real available catalog counts only if safely derived from actual data. No standalone Profit tab; profit cards/charts are opt-in, permission-gated and absent by default. Charts only when data exists and accessible data labels or summary are available.
- **Product & variant catalog (M02.1 priority):** desktop table + optional product grid toggle, real locally uploaded product thumbnail or neutral placeholder, product name/SKU, category/brand, variant count, selling price range, status; responsive filters/search by product/SKU/barcode, category, active/archive, quick Add Product, CSV Import, list management; real count/pagination. Keep current barcode scan behavior and keyboard wedge focus. Product detail: photo and identity, prices and variant chips/matrix for size and colour with edit controls, archived state and history. Add/edit forms organized into logical sections, clear field validation and saved/error/empty states. Bulk operations only where implemented; future inventory badges/qty appear when authoritative stock exists.
- **Inventory (M03–M04):** searchable variant table, available/reserved/damaged etc. as supported; colour-coded low/critical/out statuses with text, reorder action, stock movement/history details. Use same product thumbnails, filters, empty/error states. No mock stock in live software.
- **POS (M05/M09):** fast desktop scan/search and product/cart split panel, mobile touch-first barcode camera + cart, clear quantities, actual editable price within permissions, item/bill discounts, subtotal/tax/payment/total, visible confirm/print/reprint states. Never invent payments; handle scanner focus and network/printer failures. Use minimal clicks and keyboard shortcuts that do not interfere with scanning. User can easily distinguish suggested price from actual rate.
- **Dealers / payments / returns (M03/M07):** organized summary and timeline, status tags for pending/overdue/paid, due dates, purchase history, invoice links, outstanding and return settlement tracking. Barcode scan dealer details remain admin-only, default collapsed and PIN-protected on each opening/new item, lazy authorized fetch, relock on navigation/background; employee cannot see header or receive sensitive payload. No UI restyle overrides backend security.
- **Labels / printing (M06):** branded true barcode preview, label dimensions/template options, MRP and discounted price, bulk quantities, printer/preview/reprint controls. Existing historical invoice, barcode and draft data unaffected by design change.
- **Reports & settings / backup (M08/M10):** consistent date filters, charts/tables when real results exist, PDF/CSV actions permissions respected, categorized settings (store, theme/language, users/permissions, privacy, devices/printers, backup), status of backup and import; live vs read-only snapshot states prominently distinguished. Profit remains optional/off by default and confidential exports remain permission-checked.

### Implementation constraints and release plan
1. Inspect actual files `apps/frontend/src/main.tsx`, `features/Products.tsx`, `ProductEditor.tsx`, `SignIn.tsx`, `StoreForm.tsx`, `Settings.tsx`, `i18n.ts` and existing E2E tests; avoid broad unrelated rewrites.
2. Build central theme/tokens, local preference storage, common app shell, reusable page header, KPI/card, status chip, list/table/filter/empty/skeleton/loading/error, form/dialog and accessible button components; derive navigation from current role and current feature availability. Keep business APIs, data/migrations, auth, session and access rules intact. Do not add a second frontend, change local-first contract or bundle remote imagery.
3. Apply foundation now to implemented routes: Home, Catalog/list/import/editor/variants, login/setup/recovery, Settings/Backups, LAN pairing and existing POC test/scan routes. Keep development-only POC/test functions clearly labelled or appropriately gated; do not misrepresent unfinished modules. Future features use this same theme/shell; implement remaining UI screens as their planned milestones arrive.
4. Keep stable existing translated labels, automation test IDs and input behavior where possible; update tests deliberately if semantics change. Confirm focus, keyboard navigation, tab order, translated labels, visible focus, contrast, errors, disabled states and DPI scaling; avoid destructive actions or permission regressions. Dark-mode and responsive UI should be part of regression suite.
5. Before claiming done, run `npm run verify`, existing desktop/access/catalog E2E scripts as applicable and create actual screenshots of Home, product listing/detail, login and at least one mobile-width view (light/dark); screenshots are synthetic data only. Build Windows installer v0.2.1 after testing; record actual CI result and artifact, and mark physical Android/clean PC/printer tests Not Run until performed. Do not claim Android hardware verification from a responsive screenshot. Record before/after metrics on available hardware and do not degrade existing scan/POS performance.
6. Stop at M02.1 review gate before M03; user chooses/approves visual refinements and next milestone. Update status, registry, changelog, tag/artifact history. Use the latest repository state as the starting point, not M00. Later UI work stays consistent with F33.

### UI acceptance checklist (T26–T30)
- T26: centralized theme, light/dark/system persistence, branded desktop and responsive mobile shell; no overflow at target widths/scale; English/Hindi and contrast verified with screenshot evidence.
- T27: login, setup, catalog, editor, settings/backup, pairing and test routes function as before; keyboard scan/search and variant edit, CSV import, archive and role visibility match existing behavior. UI refactor does not change actual prices or data.
- T28: dashboard never displays fake business figures; no unauthorized profit/cost/dealer fields or additional Profit navigation; future actions not misleading; local connection/offline states truthful; dealer dropdown/PIN requirements preserved for subsequent M06 implementation.
- T29: table/grid responsive product presentation, actual photo or placeholder, filters and pagination, variant matrix, status badges, loading/error/empty feedback, clear controls; no unnecessary full-table/render performance regression.
- T30: regression commands, real desktop screenshots and packaged Windows build results recorded; any untested hardware clearly documented. Verify offline launch with no remote assets, no extra cloud dependencies, and test signed/unsigned installer limitations as applicable.
