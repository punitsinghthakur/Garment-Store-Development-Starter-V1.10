# ADR 0001: M00 toolchain and platform choices

Date: 2026-12-29 · Status: proposed, for review at the M00 gate · Features: F25 F26 F29 F30

## Pinned versions
Exact versions are in the workspace `package.json` files and `package-lock.json`.

| Part | Version | Why |
|---|---|---|
| Electron | 45.8.2 (Node 24.24.0) | Current stable |
| Build/test Node | 24.24.0 | Same as inside Electron, so tests run on the shipped Node version |
| NestJS | 12.7.6 | Specified backend |
| better-sqlite3 | 13.2.0 | N-API prebuilds: one binary for Node and Electron, no C++ compiler |
| React / MUI / Vite | 19.3.1 / 9.6.0 / 8.4.6 | Specified frontend |
| TypeScript | 6.0.x | typescript-eslint 8.79 does not support 7.x |
| Capacitor | 9.2.1 | Specified mobile shell |
| electron-builder | 26.18.0 | Offline NSIS installer |

## Decisions
1. **SQL migrations with better-sqlite3 instead of Prisma, for M00.** The Prisma 7.10 adapter requires
   better-sqlite3 12; 12.11.1 has no published prebuild for Electron 45 (ABI 150), so it would need a compiler or an
   older Electron. Decide on Prisma before M01 builds the real schema.
2. **npm install scripts are disabled.** npm tried to compile better-sqlite3 although its prebuild is present.
3. **The backend is a separate Electron utility process**, bundled to one file. The UI is served from `app://`; the
   main process forwards `/api`, so the page never holds the API token.
4. **Data lives in `%LOCALAPPDATA%\GarmentStorePOC`**, per Windows user, outside the install folder, and is kept on
   uninstall. A shop with several Windows accounts would need ProgramData and a service: decide in M01.
5. **LAN is off by default.** HTTPS listens on private IPv4 addresses only, port 47615, with a self-signed certificate
   whose SHA-256 the phone pins from the QR. mDNS only suggests addresses; it is never trusted.
6. **Android sends API traffic through a native plugin**, because a WebView cannot pin a local certificate.
   Consequence: Socket.IO cannot run directly in the WebView either. M00 polls a revision number every 2 seconds;
   M09 needs a native socket if faster updates are wanted.
   The app targets Android SDK 36: 37 adds a separate local-network permission, to be handled in M09.
7. **Barcode reading uses ZXing in JavaScript** on both platforms, fully offline. If real phones prove slow, replace it
   behind the scanner component with a native reader.

8. **Android build deferred by the owner on 2026-12-29**; desktop continues first. The Android source is written but has
   never been compiled. It needs JDK 21 and Android SDK 37 (compile). The owner agreed to the SDK licence, but nothing
   was installed or accepted before the pause; confirm again when work resumes.

## Known limits of the POC
- No user login or dealer PIN (M01/M06). Whoever uses the Windows account is the desktop user.
- Backups are not encrypted (M10). Use dummy data only.
- The TLS private key is a file protected only by the Windows account.
- The installer is unsigned: Windows SmartScreen will warn.
- The installer adds no firewall rule. Windows asks when LAN is first enabled.

## Licences
Main runtime dependencies are MIT, Apache-2.0 or ISC as published by their authors. A full generated licence report
is still to be done before distribution (M11).
