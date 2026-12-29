# Project status

Date: 2026-12-29
Current milestone: **M02 catalog code pushed (v0.2.0); review baseline evidence, then M02.1 professional UI/UX (planned v0.2.1), before M03.** M00 desktop is done; its Android, clean-PC and paper-print gates remain open.
Owner decision 2026-12-29: do Android later and start M01 before the M00 gate is complete.
Application state: v0.2.0 package version on m02-catalog; successful CI and Windows installer workflow observed for commit 514e1a98485c578440017bec875cbe8069e7dcca. Do not infer physical hardware acceptance or full M02 completion from build success. M01 local installer was unsigned/unpublished; confirm latest release/artifact evidence before distribution.
Evidence and limits: see the handoff log below and actual CI evidence. Prior M02 documentation was stale; confirm specific M02 tests and update feature evidence before marking F03/F04/F05/F11 complete.

## Next action — M02.1 (F33) after M02 baseline review
- [ ] Review actual M02 catalog code/tests and record exact results.
- [ ] Implement central theme, Light/Dark/System, shared responsive shell and reusable UI components for existing screens.
- [ ] Improve catalog list/detail/editor and login/settings/pairing; no invented stock/sales figures or unavailable actions; preserve access and privacy.
- [ ] Apply shared design to later screens during their milestones. Test T26–T30 and save actual desktop/mobile-width screenshots, verify/build & report hardware Not Run where appropriate.
- [ ] Review v0.2.1 UI with owner before M03. See MASTER_ROADMAP.md §16 for full spec.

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
