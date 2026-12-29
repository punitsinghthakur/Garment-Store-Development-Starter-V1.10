// Runs typecheck, lint and tests side by side; fails if any of them fails.
// `node scripts/verify.mjs test` runs one of them; further arguments go to that tool.
import { spawn } from 'node:child_process';
import path from 'node:path';

const jobs = {
  typecheck: ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.json'],
  lint: ['node_modules/eslint/bin/eslint.js', '.', '--cache', '--cache-strategy', 'content', '--cache-location', '.tools/cache/eslint'],
  test: ['node_modules/vitest/vitest.mjs', 'run'],
};
// Vitest loads itself twice, and finds no tests, when the shell's drive letter is lower case.
const cwd = path.resolve(import.meta.dirname, '..').replace(/^[a-z]:/, (d) => d.toUpperCase());
const [only, ...extra] = process.argv.slice(2);
const chosen = Object.entries(jobs).filter(([name]) => !only || name === only);
if (chosen.length === 0) throw new Error(`Unknown check: ${only}`);

const codes = await Promise.all(
  chosen.map(
    ([name, args]) =>
      new Promise((resolve) => {
        const started = Date.now();
        let out = '';
        const p = spawn(process.execPath, [...args, ...extra], { cwd });
        p.stdout.on('data', (d) => (out += d));
        p.stderr.on('data', (d) => (out += d));
        p.on('close', (code) => {
          console.log(`\n=== ${name}: ${code === 0 ? 'PASS' : 'FAIL'} (${((Date.now() - started) / 1000).toFixed(1)} s)\n${out.trim()}`);
          resolve(code);
        });
      }),
  ),
);
process.exit(codes.some((c) => c !== 0) ? 1 : 0);
