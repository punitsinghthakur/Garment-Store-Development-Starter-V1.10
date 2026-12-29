// Builds the UI, the bundled backend and the Electron shell into apps/desktop/dist.
import { build } from 'esbuild';
import { build as viteBuild } from 'vite';
import bwipjs from 'bwip-js/node';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, 'apps/desktop/dist');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const icon = path.join(root, 'apps/desktop/build/icon.png');
if (!fs.existsSync(icon)) {
  fs.mkdirSync(path.dirname(icon), { recursive: true });
  fs.writeFileSync(icon, await bwipjs.toBuffer({ bcid: 'qrcode', text: 'GARMENT STORE POC', scale: 12, padding: 4, backgroundcolor: 'FFFFFF' }));
}
fs.copyFileSync(icon, path.join(out, 'icon.png'));

const node = {
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'esm',
  tsconfig: path.join(root, 'tsconfig.json'),
  logLevel: 'warning',
  // CommonJS dependencies inside an ESM bundle still call require().
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
};
await Promise.all([
  build({
    ...node,
    entryPoints: [path.join(root, 'apps/backend/src/main.ts')],
    outfile: path.join(out, 'backend.mjs'),
    external: ['better-sqlite3', '@nestjs/websockets', '@nestjs/websockets/*', '@nestjs/microservices', '@nestjs/microservices/*', 'class-transformer', 'class-transformer/*', 'class-validator'],
  }),
  build({ ...node, entryPoints: [path.join(root, 'apps/desktop/src/main.ts')], outfile: path.join(out, 'main.mjs'), external: ['electron'] }),
  viteBuild({ root: path.join(root, 'apps/frontend'), logLevel: 'warn' }),
]);
fs.cpSync(path.join(root, 'apps/frontend/dist'), path.join(out, 'ui'), { recursive: true });
console.log('built', out);
