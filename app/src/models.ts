// The models that read a label and find a bottle, on their way while the photos are taken. The workers look for them here.
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';

const READER = [wasmUrl, '/models/det.onnx', '/models/rec.onnx', '/models/dict.json'], BOTTLE = ['/models/bottle.onnx'];
let reader: Promise<void> | undefined, bottle: Promise<void> | undefined;

async function keep(files: string[]) {
  const cache = await caches.open('label-reader-v1');
  await Promise.all(files.map(async (file) => {
    const url = new URL(file, location.href).href;
    if (await cache.match(url)) return;
    const response = await fetch(url);
    // A missing file may come back as the app's own page. The body goes straight to the disk, not through the memory.
    if (response.ok && response.body && !response.headers.get('content-type')?.includes('text/html')) await cache.put(url, new Response(response.body));
  }));
}

/** Starts the downloads that are missing, those of the reader first. It never fails: a worker downloads what it does not find. */
export function fetchModels() {
  reader ??= keep(READER).catch(() => { reader = undefined; });
  bottle ??= reader.then(() => keep(BOTTLE)).catch(() => { bottle = undefined; });
}

/** Downloads under way, so that a worker does not ask for the same again. */
export const readerModels = () => Promise.resolve(reader);
export const bottleModel = () => Promise.resolve(bottle);
