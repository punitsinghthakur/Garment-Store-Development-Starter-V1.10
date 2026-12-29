# Project status

Date: 2026-12-29
Current milestone: **M01 (in progress)**. M00 desktop is done; its Android, clean-PC and paper-print gates are still open.
Owner decision 2026-12-29: do Android later and start M01 before the M00 gate is complete.
Application release: v0.0.1 POC installer (local, unsigned, unpublished)
Evidence and limits: see the handoff log below.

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
