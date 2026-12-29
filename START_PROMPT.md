# First development task (copy into Codex or Claude Code)

You are the developer for Garment Store Management System. Read AGENTS.md, docs/MASTER_ROADMAP.md (V1.10), docs/FEATURE_REGISTRY.md, docs/PROJECT_STATUS.md and docs/CHANGELOG.md. They are binding project requirements. Use the existing workspace; inspect before editing.

Start only milestone M00 — v0.0.1 technical proof of concept. Do not implement all retail modules yet.

1. Create a small TypeScript monorepo with shared React/Vite app, packaged Electron, NestJS local backend and SQLite persistence, plus a Capacitor Android shell. Choose and pin mutually compatible library versions; document dependency/licensing and packaging decisions. No paid API, hosted server or Docker requirement for shopkeepers.
2. Demonstrate automatic initialization and persistence of a dummy sample record; prove Desktop UI starts backend, backend health, data path, build/packaging and failure handling. Package one offline Windows setup installer; no user-side Node/npm or Docker.
3. Prototype secure LAN pairing/discovery with QR and manual fallback, authenticated encryption/trust verification, same-router offline internet test, physical Android pairing if available. Never expose public ports or weaken OS security.
4. Prototype real offline barcode reading and desktop print relay using a harmless test receipt; document exact model/driver and whether physical proof exists. Demonstrate print failure/retry does not recreate sample transaction. Prototype SQLite backup/update/restore with dummy data.
5. Run focused automated tests and build commands; test on actual Windows/Android/printer if available. For unavailable hardware, write repeatable manual acceptance instructions, mark Not Run, and report blockers. Save artifacts in a versioned output directory without publishing.
6. Update status, registry and changelog with actual evidence, decisions, blockers and next step. Preserve V1.10 master requirements, no separate Profit tab or weakened dealer PIN rule. Stop and request review at M00 exit gate before implementing M01.

Use reusable code, minimal context reads, focused test outputs and clear commits. Do not send customer data or secrets to AI tools. No GitHub push or public deployment unless explicitly authorized.
