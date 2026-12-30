# Garment Store Management — Development Starter V1.10

The specification plus the desktop application, built milestone by milestone. **v0.3.0-alpha.3 (part of M03)** has shop setup, users and permissions, products with sizes, colours, prices, barcodes and CSV import, dealers, direct purchase receipts and stock balances. Purchase orders, GST split, payments and billing are not there yet: use dummy data only.

## Start here
1. Extract into a new project directory (or copy into the root of your intended empty Git repository; do not overwrite existing docs blindly).
2. Open that directory in your preferred coding environment. Read `docs/MASTER_ROADMAP.md`.
3. Open Codex or Claude Code and paste `START_PROMPT.md`.
4. Work on M00 first: prove a self-contained offline EXE, SQLite persistence, secure Android LAN connectivity and printing path. Review physical-device tests before proceeding.

## Files
- `docs/MASTER_ROADMAP.md`: authoritative consolidated specification, flows, architecture, schema, APIs, milestones, tests.
- `AGENTS.md`: shared coding-agent rules, recognized by Codex.
- `CLAUDE.md`: Claude Code entry, points to the same rules.
- `docs/FEATURE_REGISTRY.md`: permanent feature IDs and current status.
- `docs/PROJECT_STATUS.md`: next task, gates, evidence and handoff.
- `docs/CHANGELOG.md`: roadmap history and future revision log.
- `START_PROMPT.md`: copy-paste first task.

- `docs/adr/`: technical decisions and their reasons.
- `tests/hardware/M00_MANUAL_TESTS.md`: tests that need a real PC, phone or printer.

Preserve this versioned baseline and revise documents when new requirements are authorized.

## Source layout
- `apps/backend`: NestJS API, SQLite storage, migrations, backup, LAN server
- `apps/desktop`: Electron shell, printing, installer configuration
- `apps/frontend`: React UI for desktop and Android; `android/` is the Capacitor project
- `packages/contracts`: types and validation shared by all of them

## Developer commands
Needs Node 24.11 or newer (developers only; shopkeepers need nothing). A portable copy may be kept in `.tools/node24`.

| Command | Does |
|---|---|
| `npm ci` then `npm run setup` | Installs packages, then the Electron binary |
| `npm start` | Builds and opens the app |
| `npm run verify` | Typecheck, lint and tests, side by side |
| `npm run e2e` | Drives the real desktop app; add `-- --lan` for pairing with a simulated phone |
| `npm run e2e:access` | Checks setup, users and permissions through the screens |
| `npm run e2e:catalog` | Checks products, prices, barcodes and CSV import through the screens |
| `npm run e2e:ui` | Checks themes, languages and screen widths; saves screenshots in `test-results/ui/` |
| `npm run package` | Makes the installer in `artifacts/v<version>/` |
| `npm run e2e:installer` | Tests install, upgrade from the previous release's installer, and uninstall |
| `node tests/e2e/upgrade.mjs <old.exe> <new.exe>` | Tests an upgrade in a temporary folder, without touching an installed app |
| `npm run android:sync` | Copies the UI into the Android project |

## Getting the installer
- On this PC: `npm run package`, then open `artifacts/v<version>/`.
- From GitHub: every push runs the *Windows installer* workflow. Open Actions, choose the run, and download `GarmentStore-Windows-Installer` under Artifacts. It is kept for 7 days.

All generated files, tools and caches stay inside this folder in git-ignored directories.
