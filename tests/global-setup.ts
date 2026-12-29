import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { TestProject } from 'vitest/node';
import { startBackend } from '../apps/backend/src/app';
import { TOKEN, owner, shop } from './fixtures';

declare module 'vitest' {
  export interface ProvidedContext {
    template: { dir: string; session: string };
  }
}

/** Sets up one shop. Every test then works on its own copy, instead of repeating slow key and password work. */
export default async function setup(project: TestProject) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'garment-template-'));
  const backend = await startBackend({ dataDir: dir, desktopToken: TOKEN });
  const res = await fetch(`http://127.0.0.1:${backend.port}/api/v1/setup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({ store: shop, owner }),
  });
  const { token } = (await res.json()) as { token: string };
  await backend.close();
  project.provide('template', { dir, session: token });
  return () => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
