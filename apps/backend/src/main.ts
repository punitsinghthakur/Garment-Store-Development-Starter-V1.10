import type { PrintDispatch } from '@garment/contracts';
import { startBackend } from './app';

/** Entry point inside an Electron utilityProcess; talks to the main process by message port. */
interface Port {
  postMessage(message: unknown): void;
  on(event: 'message', listener: (e: { data: HostMessage }) => void): void;
}
export type HostMessage =
  | { type: 'printers'; printers: string[] }
  | { type: 'print-result'; jobId: string; attempt: number; ok: boolean; error: string | null }
  | { type: 'stop' };
export type BackendMessage =
  | { type: 'ready'; port: number }
  | { type: 'fatal'; message: string }
  | { type: 'print'; job: PrintDispatch };

const port = (process as unknown as { parentPort: Port }).parentPort;
const send = (m: BackendMessage) => port.postMessage(m);

try {
  const backend = await startBackend({
    dataDir: process.env.GARMENT_DATA_DIR!,
    desktopToken: process.env.GARMENT_DESKTOP_TOKEN!,
  });
  port.on('message', ({ data }) => {
    if (data.type === 'printers') {
      backend.prints.attach(data.printers, (job) => send({ type: 'print', job }));
    } else if (data.type === 'print-result') {
      backend.prints.result(data.jobId, data.attempt, data.ok ? 'accepted' : 'failed', data.error);
    } else {
      void backend.close().finally(() => process.exit(0));
    }
  });
  send({ type: 'ready', port: backend.port });
} catch (error) {
  send({ type: 'fatal', message: (error as Error).message });
  setTimeout(() => process.exit(1), 200);
}
