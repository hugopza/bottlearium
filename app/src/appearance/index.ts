// readAppearance(photos) reads on the device what the drawn bottle copies from the real one, in a throw-away worker.
import type { Appearance, LabelPicture } from '../model.ts';
import { bottleModel } from '../models.ts';
import type { Answer, Question } from './worker.ts';

export { suggestCategory } from './category.ts';

export type BottlePhotos = {
  /** Close photo of the front label: its pixels. The back label has its own reading. */
  front?: Blob;
  /** The whole bottle: shape, colours, capsule, and where the label sits. */
  whole?: Blob;
};

/** The models could not be downloaded: worth trying again later. */
export class DownloadError extends Error {}

const PATIENCE = 90, DOWNLOAD = 300; // In seconds.
let waiting: Promise<unknown> = Promise.resolve(); // one bottle, and one worker, at a time

/**
 * Whatever the photos show reliably, which may be nothing: `{}`. Rejects when `signal` aborts, with a `DownloadError`,
 * or when the photos cannot be read. Not to be used while the label reader works: a phone may not have the memory for both.
 */
export function readAppearance({ front, whole }: BottlePhotos, signal?: AbortSignal): Promise<Appearance> {
  return ask({ front, whole }, signal);
}

/** The label behind, from its close photo; nothing when it does not come out clean. `known` is what the other photos showed. */
export async function readBackLabel(back: Blob, { profile, label }: Appearance = {}, signal?: AbortSignal): Promise<LabelPicture | undefined> {
  return (await ask({ back, known: { profile, label } }, signal)).label;
}

function ask(question: Question, signal?: AbortSignal) {
  const turn = waiting.then(bottleModel).then(() => read(question, signal));
  waiting = turn.catch(() => {});
  return turn;
}

function read(question: Question, signal?: AbortSignal): Promise<Appearance> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    const finish = (done: () => void) => {
      clearInterval(timer);
      signal?.removeEventListener('abort', abort);
      worker.terminate(); // Gives all its memory back.
      done();
    };
    const abort = () => finish(() => reject(signal!.reason));
    // Counted second by second: while the phone keeps the app asleep the worker sleeps too, and that is not its fault.
    let left = DOWNLOAD, late = () => new DownloadError() as Error;
    const timer = setInterval(() => { if (!--left) finish(() => reject(late())); }, 1000);
    signal?.addEventListener('abort', abort);
    worker.onerror = (event) => finish(() => reject(new Error(event.message)));
    worker.onmessage = ({ data }: MessageEvent<Answer>) => {
      if (data === 'ready') {
        left = PATIENCE;
        late = () => new Error('Timeout');
      } else if ('failed' in data) finish(() => reject(data.failed === 'download' ? new DownloadError() : new Error(data.failed)));
      else finish(() => {
        const { label, labelBlob, foil, ...rest } = data;
        resolve({ ...rest, ...(label && labelBlob && { label: { ...label, id: crypto.randomUUID(), blob: labelBlob } }), ...(foil && { neck: { ...foil, id: crypto.randomUUID() } }) });
      });
    };
    worker.postMessage({ ...question, model: new URL('/models/bottle.onnx', location.href).href });
  });
}
