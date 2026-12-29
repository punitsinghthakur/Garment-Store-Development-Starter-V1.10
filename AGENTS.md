# Project instructions for coding agents

Canonical plan: docs/MASTER_ROADMAP.md (V1.11 or later). Read docs/PROJECT_STATUS.md, docs/FEATURE_REGISTRY.md and docs/CHANGELOG.md before work; consult only relevant roadmap sections for the task.

- Codex, Claude Code and humans follow identical requirements. Do not start a new feature or milestone without checking current status and dependencies.
- Resume the next milestone in docs/PROJECT_STATUS.md and roadmap §12/§14; do not restart M00 from the historical START_PROMPT.md. For current m02-catalog review M02 evidence, then implement M02.1/F33 professional UI (§16) before M03; stop at review gate. Keep deferred hardware acceptance explicitly Not Run.
- All UI work follows the centralized professional design system in roadmap §16: existing React/MUI theme and components, light/dark/system, responsive desktop/mobile, Hindi/English, accessible lightweight interfaces. No mock business values in live screens, unauthorized data or unavailable misleading controls. Preserve API/domain/security behavior and run regression including T26–T30.
- Keep Windows offline EXE, shared React frontend, local NestJS/SQLite authority, Android Capacitor on local LAN, and read-only portable snapshot. No required cloud, Docker, public access, paid APIs, internet activation, or telemetry.
- Never add a Profit navigation tab; default visibility OFF with server-enforced surface settings. Admin-only barcode dealer details collapsed, separate 4-digit PIN step-up each opening. Enforce authorization and relocking at server and UI; don't encode secrets in labels.
- All inventory/invoice/payment/return writes must be atomic/idempotent and auditable. Reject overselling; preserve original prices and tax/cost snapshots. No offline mobile write replay. Use synthetic fixtures, not real store data.
- Implementation: use focused reads, reusable typed contracts, platform adapters, migrations, tests. No unrelated rewrite, silent scope removal or destructive deletion. Respect existing changes. No cloud deployment/publish/push/paid actions without express authorization.
- Run relevant tests, lint/typecheck, record exact results plus Not Run/manual blockers. Do not claim real Windows, Android, barcode or printer test if not performed. Update PROJECT_STATUS.md, FEATURE_REGISTRY.md and CHANGELOG.md on every task. Preserve tags/releases and document versions; new requirements receive stable IDs and explicit revision.
- Do not concurrently edit same files with another agent. Coordinate different branches if user requests parallel work.
