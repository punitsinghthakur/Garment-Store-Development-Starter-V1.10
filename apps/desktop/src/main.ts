import { app, BrowserWindow, Menu, Tray, dialog, nativeImage, net, protocol, session, utilityProcess, type UtilityProcess } from 'electron';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { PrintDispatch } from '@garment/contracts';
import type { BackendMessage, HostMessage } from '../../backend/src/main';
import { PDF_PRINTER, printReceipt } from './print';

const ORIGIN = 'app://garment';
const CSP =
  "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; " +
  "connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";

// Per Windows user, writable, outside the install folder; survives upgrade and uninstall.
const dataRoot =
  process.env.GARMENT_DATA_ROOT ?? path.join(process.env.LOCALAPPDATA ?? app.getPath('appData'), 'GarmentStorePOC');
app.setPath('userData', path.join(dataRoot, 'shell'));
const dataDir = path.join(dataRoot, 'data');

const desktopToken = randomBytes(32).toString('base64url');
let backend: UtilityProcess | null = null;
let apiPort = 0;
let window: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

function log(message: string) {
  try {
    fs.mkdirSync(dataRoot, { recursive: true });
    fs.appendFileSync(path.join(dataRoot, 'app.log'), `${new Date().toISOString()} ${message}\n`);
  } catch {
    // Logging must never stop the shop.
  }
}

function startBackend(): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = utilityProcess.fork(path.join(import.meta.dirname, 'backend.mjs'), [], {
      serviceName: 'Garment Store Server',
      env: { ...process.env, GARMENT_DATA_DIR: dataDir, GARMENT_DESKTOP_TOKEN: desktopToken },
      stdio: 'pipe',
    });
    backend = child;
    child.stderr?.on('data', (d: Buffer) => log(`backend: ${d.toString().trim()}`));
    const timer = setTimeout(() => reject(new Error('The local server did not start in 30 seconds.')), 30_000);
    child.on('message', (m: BackendMessage) => {
      if (m.type === 'ready') {
        clearTimeout(timer);
        apiPort = m.port;
        resolve();
      } else if (m.type === 'fatal') {
        clearTimeout(timer);
        reject(new Error(m.message));
      } else {
        void print(m.job);
      }
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      log(`backend exit ${code}`);
      apiPort = 0;
      backend = null;
      reject(new Error(`The local server stopped (code ${code}).`));
      if (!quitting && window) void restartBackend();
    });
  });
}

let restarts: number[] = [];
async function restartBackend() {
  restarts = restarts.filter((t) => t > Date.now() - 60_000);
  if (restarts.length >= 3) return fail(new Error('The local server keeps stopping. See app.log.'));
  restarts.push(Date.now());
  try {
    await startBackend();
    await announcePrinters();
  } catch (e) {
    fail(e as Error);
  }
}

function fail(error: Error) {
  log(`fatal: ${error.message}`);
  if (!process.env.GARMENT_NO_DIALOG) {
    dialog.showErrorBox('Garment Store', `${error.message}\n\nData folder: ${dataRoot}`);
  }
  quitting = true;
  app.exit(1);
}

const tell = (m: HostMessage) => backend?.postMessage(m);

async function announcePrinters() {
  const printers = (await window!.webContents.getPrintersAsync()).map((p) => p.name);
  tell({ type: 'printers', printers: [PDF_PRINTER, ...printers] });
}

async function print(job: PrintDispatch) {
  let error: string | null = null;
  try {
    await printReceipt(job, path.join(dataRoot, 'receipts'));
  } catch (e) {
    error = (e as Error).message;
  }
  log(`print ${job.jobId} attempt ${job.attempt} on ${job.printer}: ${error ?? 'accepted'}`);
  tell({ type: 'print-result', jobId: job.jobId, attempt: job.attempt, ok: !error, error });
}

/** Serves the bundled UI and forwards /api to the local server, so the page never sees the token. */
async function handleRequest(request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (url.host !== 'garment') return new Response(null, { status: 404 });
  if (url.pathname.startsWith('/api/')) {
    if (!apiPort) return Response.json({ message: 'Local server is starting' }, { status: 503 });
    const headers: Record<string, string> = { authorization: `Bearer ${desktopToken}` };
    const type = request.headers.get('content-type');
    if (type) headers['content-type'] = type;
    const userSession = request.headers.get('x-session');
    if (userSession) headers['x-session'] = userSession;
    const body = request.method === 'GET' ? undefined : await request.arrayBuffer();
    try {
      return await fetch(`http://127.0.0.1:${apiPort}${url.pathname}${url.search}`, {
        method: request.method,
        headers,
        body: body?.byteLength ? body : undefined,
      });
    } catch {
      return Response.json({ message: 'Local server is not reachable' }, { status: 503 });
    }
  }
  const root = path.join(import.meta.dirname, 'ui');
  const file = path.normalize(path.join(root, url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname)));
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) return new Response(null, { status: 404 });
  const res = await net.fetch(pathToFileURL(file).toString());
  const headers = new Headers(res.headers);
  headers.set('content-security-policy', CSP);
  headers.set('x-content-type-options', 'nosniff');
  return new Response(res.body, { status: res.status, headers });
}

function createWindow() {
  window = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 360,
    minHeight: 480,
    show: false,
    icon: path.join(import.meta.dirname, 'icon.png'),
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(`${ORIGIN}/`)) e.preventDefault();
  });
  window.once('ready-to-show', () => window?.show());
  // Phones depend on this PC, so closing the window keeps the server running in the tray.
  window.on('close', (e) => {
    if (quitting) return;
    e.preventDefault();
    window?.hide();
  });
}

function createTray() {
  tray = new Tray(nativeImage.createFromPath(path.join(import.meta.dirname, 'icon.png')).resize({ width: 16, height: 16 }));
  tray.setToolTip('Garment Store — server running');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open / खोलें', click: () => window?.show() },
      { label: 'Quit and stop server / बंद करें', click: () => app.quit() },
    ]),
  );
  tray.on('double-click', () => window?.show());
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    window?.show();
    window?.focus();
  });
  app.on('window-all-closed', () => {});
  app.on('before-quit', (e) => {
    quitting = true;
    if (!backend) return;
    e.preventDefault();
    const child = backend;
    const timer = setTimeout(() => child.kill(), 5000);
    child.once('exit', () => {
      clearTimeout(timer);
      app.quit();
    });
    tell({ type: 'stop' });
  });
  void app.whenReady().then(async () => {
    const started = performance.now();
    Menu.setApplicationMenu(null);
    protocol.handle('app', handleRequest);
    session.defaultSession.setPermissionRequestHandler((wc, permission, allow) =>
      allow(permission === 'media' && wc.getURL().startsWith(`${ORIGIN}/`)),
    );
    try {
      createWindow();
      // Show the window at once; the page says "Starting" until the server answers.
      const page = window!.loadURL(`${ORIGIN}/`);
      await Promise.all([startBackend(), page]);
      createTray();
      await announcePrinters();
      log(`ready in ${Math.round(performance.now() - started)} ms, version ${app.getVersion()}`);
    } catch (e) {
      fail(e as Error);
    }
  });
}
