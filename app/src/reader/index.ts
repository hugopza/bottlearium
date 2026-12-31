// readLabel(photo) reads a label on the device, in a throw-away worker that loads the models on demand.
import { readerModels } from '../models.ts';
import type { Known, ReadErrorCode, Reading } from './types.ts';

export { findOwned } from './match.ts';
export type { Fields, Quality, Reading } from './types.ts';

export class ReadError extends Error {
  code: ReadErrorCode;

  constructor(code: ReadErrorCode, message?: string) {
    super(message || code);
    this.name = 'ReadError';
    this.code = code;
  }
}

let cancelCurrent: (() => void) | undefined; // only one reading (and one worker) at a time

export async function readLabel(blob: Blob, { signal, timeout = 90000, modelsUrl = '/models/', knownProducers = [], knownNames = [] }:
  Partial<Known> & { signal?: AbortSignal; timeout?: number; modelsUrl?: string } = {}): Promise<Reading> {
  await readerModels();
  cancelCurrent?.();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new ReadError('aborted'));
    let worker: Worker;
    try { worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }); }
    catch { return reject(new ReadError('failed')); }
    const finish = (outcome: ReadError | Reading) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      worker.terminate();
      if (cancelCurrent === abort) cancelCurrent = undefined;
      if (outcome instanceof ReadError) reject(outcome);
      else resolve(outcome);
    };
    const abort = () => finish(new ReadError('aborted'));
    const timer = setTimeout(() => finish(new ReadError('timeout')), timeout);
    cancelCurrent = abort;
    signal?.addEventListener('abort', abort);
    worker.onerror = (event) => finish(new ReadError('failed', event.message));
    worker.onmessage = ({ data }) => finish(data.error ? new ReadError(data.error.code, data.error.message) : data.result);
    const known: Known = { knownProducers, knownNames };
    worker.postMessage({ blob, modelsUrl: new URL(modelsUrl, location.href).href, known });
  });
}
