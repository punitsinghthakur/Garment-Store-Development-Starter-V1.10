# Documentation and application changelog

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
None. Begin at M00/v0.0.1. For every future release record feature IDs, exact changes, migrations, tested/untested cases, artifact checksums and known issues.
