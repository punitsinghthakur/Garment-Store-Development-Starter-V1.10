# Project status — V1.10 baseline

Date: 2026-12-29
Current milestone: **M00 (not started)**
Application release: none
Work completed: documentation only
Implementation: 0 features implemented or tested; no repository, EXE, APK, database or physical tests verified.

## Next action: M00 POC
- [ ] Choose/pin compatible toolchain and record ADR (runtime/build/SQLite driver).
- [ ] Shared React shell + bundled Electron and local NestJS worker.
- [ ] Persistent sample SQLite record with migrations and safe data directory.
- [ ] Self-contained offline NSIS Windows installer, startup/health/uninstall/upgrade.
- [ ] Clean Windows installation test (without preinstalled Node/Docker, internet disconnected).
- [ ] Android shell; secure QR approval, LAN discovery/manual fallback; verify encrypted traffic and reconnect.
- [ ] Physical Android test with router WAN disconnected; no live write outside LAN.
- [ ] Offline barcode scan and desktop printer relay prototype, physical print if hardware available.
- [ ] Consistent backup/restore and migration recovery of sample data.
- [ ] Baseline 4 GB / 8 GB machine latency and memory measurements if available.
- [ ] Record test commands, actual results, artifacts, known blockers; user review before M01.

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
