import { expect, test } from 'vitest';
import type { PrintDispatch } from '@garment/contracts';
import { PrintService, SampleService } from '../../apps/backend/src/services';
import { Store } from '../../apps/backend/src/store';
import { onCleanup, tempDir } from '../helpers';

async function setup(timeoutMs?: number) {
  const store = await Store.open(tempDir());
  const samples = new SampleService(store);
  const prints = new PrintService(store, samples, timeoutMs);
  onCleanup(() => {
    prints.stop();
    store.close();
  });
  const sent: PrintDispatch[] = [];
  const attach = () => prints.attach(['P'], (j) => void sent.push(j));
  const sample = samples.create({ requestId: 'sample-001', name: 'Shirt', quantity: 2 }, 'test');
  const job = () => prints.create({ requestId: 'print-0001', sampleId: sample.id, printer: 'P' }, 'test');
  return { samples, prints, sent, attach, job };
}

test('failure and retry reuse the job and never add a sample', async () => {
  const { samples, prints, sent, attach, job } = await setup();
  attach();
  const { id } = job();
  prints.result(id, 1, 'failed', 'Out of paper');
  expect(prints.get(id)).toMatchObject({ status: 'failed', error: 'Out of paper' });
  prints.retry(id, false, 'test');
  prints.result(id, 1, 'failed', 'late answer for attempt 1');
  expect(prints.get(id).status).toBe('printing');
  prints.result(id, 2, 'accepted', null);
  expect(prints.get(id)).toMatchObject({ status: 'accepted', attempts: 2, error: null });
  expect(sent.map((s) => s.attempt)).toEqual([1, 2]);
  expect(samples.list()).toHaveLength(1);
});

test('same print request is sent once', async () => {
  const { sent, attach, job } = await setup();
  attach();
  expect(job().id).toBe(job().id);
  expect(sent).toHaveLength(1);
});

test('no answer means uncertain, and a reprint must be confirmed', async () => {
  const { prints, attach, job } = await setup(20);
  attach();
  const { id } = job();
  await expect.poll(() => prints.get(id).status).toBe('unknown');
  expect(() => prints.retry(id, false, 'test')).toThrow(/already be on paper/);
  expect(prints.retry(id, true, 'test').attempts).toBe(2);
});

test('restart: interrupted job becomes uncertain and is not resent', async () => {
  const { prints, sent, attach, job } = await setup();
  attach();
  const { id } = job();
  attach();
  expect(prints.get(id).status).toBe('unknown');
  expect(sent).toHaveLength(1);
});
