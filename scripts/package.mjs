// Makes artifacts/v<version>/GarmentStorePOC-Setup-<version>-x64.exe and SHA256SUMS.txt.
// `--upgrade-test` first makes an older build (0.0.0-upgradetest, schema 1) to upgrade from.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const release = JSON.parse(fs.readFileSync(path.join(root, 'apps/desktop/package.json'))).version;
// Keep electron-builder's downloads in this folder. Its helper scripts are CommonJS, unlike this project.
const cache = path.join(root, '.tools/eb-cache');
fs.mkdirSync(cache, { recursive: true });
fs.writeFileSync(path.join(cache, 'package.json'), '{ "type": "commonjs" }\n');
const env = { ...process.env, ELECTRON_BUILDER_CACHE: cache };

const run = (...args) => {
  const r = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit', env });
  if (r.status !== 0) process.exit(r.status ?? 1);
};
function pack(version, ...buildArgs) {
  run('scripts/build.mjs', ...buildArgs);
  run('node_modules/electron-builder/cli.js', '--projectDir', 'apps/desktop', '--win', '--publish', 'never',
    '-c.electronDist=../../node_modules/electron/dist', `-c.extraMetadata.version=${version}`,
    // The upgrade-test build is never shipped, so do not spend minutes compressing it.
    ...(version === release ? [] : ['-c.compression=store']));
  const dir = path.join(root, 'artifacts', `v${version}`);
  const sums = fs.readdirSync(dir).filter((f) => f.endsWith('.exe'))
    .map((f) => `${createHash('sha256').update(fs.readFileSync(path.join(dir, f))).digest('hex')}  ${f}`);
  fs.writeFileSync(path.join(dir, 'SHA256SUMS.txt'), `${sums.join('\n')}\n`);
  console.log(sums.join('\n'));
}
const both = process.argv.includes('--upgrade-test');
if (both) pack('0.0.0-upgradetest', '--schema', '1');
pack(release, ...(both ? ['--reuse-ui'] : []));
