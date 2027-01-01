// A small U2-Net finds the bottle; everything else is measured on the pixels.
import * as ort from 'onnxruntime-web/wasm';
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import { analyse, analyseBack } from './analyse.ts';
import type { Analysis } from './analyse.ts';
import type { Appearance } from '../model.ts';
import { readNeck } from './neck.ts';
import type { Neck } from './neck.ts';
import { findSilhouette } from './silhouette.ts';
import { clamp } from './image.ts';
import type { Pixels } from './image.ts';
import type { Mask } from './silhouette.ts';

export type Answer = 'ready' | { failed: string } | Omit<Analysis, 'image'> & { labelBlob?: Blob; foil?: Neck['foil'] & { blob: Blob } };

const LONGEST = 2400; // Enough for a label 700 pixels wide, and bearable for the memory of a phone.
const SIDE = 320;

async function download(url: string) {
  // The runtime is the same one the label reader keeps.
  let cache: Cache | undefined;
  try { cache = await caches.open('label-reader-v1'); } catch { /* No cache outside https or localhost. */ }
  const hit = await cache?.match(url);
  if (hit) return new Uint8Array(await hit.arrayBuffer());
  const response = await fetch(url);
  // A missing file may come back as the app's own page.
  if (!response.ok || response.headers.get('content-type')?.includes('text/html')) throw new Error(`Cannot load ${url}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  await cache?.put(url, new Response(bytes)).catch(() => {});
  return bytes;
}

async function decode(blob: Blob): Promise<Pixels> {
  const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  const k = Math.min(1, LONGEST / Math.max(bitmap.width, bitmap.height));
  const canvas = new OffscreenCanvas(Math.round(bitmap.width * k), Math.round(bitmap.height * k));
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return context.getImageData(0, 0, canvas.width, canvas.height);
}

async function openModel(wasm: Uint8Array<ArrayBuffer>, bytes: Uint8Array<ArrayBuffer>) {
  ort.env.wasm.wasmBinary = wasm;
  ort.env.wasm.numThreads = crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
  const session = await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'], logSeverityLevel: 3 });
  return async (photo: Pixels): Promise<Mask> => {
    // The whole photo, not stretched, in the middle of the square that the model looks at.
    const k = Math.max(photo.width, photo.height) / SIDE, width = Math.round(photo.width / k), height = Math.round(photo.height / k);
    const left = (SIDE - width) >> 1, top = (SIDE - height) >> 1, input = new Float32Array(3 * SIDE * SIDE);
    for (let y = 0; y < SIDE; y++) for (let x = 0; x < SIDE; x++) {
      const sum = [0, 0, 0];
      for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
        const px = clamp(Math.floor((x - left + (i + 0.5) / 4) * k), 0, photo.width - 1);
        const py = clamp(Math.floor((y - top + (j + 0.5) / 4) * k), 0, photo.height - 1);
        for (let c = 0; c < 3; c++) sum[c] += photo.data[(py * photo.width + px) * 4 + c];
      }
      for (let c = 0; c < 3; c++) input[c * SIDE * SIDE + y * SIDE + x] = (sum[c] / 16 / 255 - [0.485, 0.456, 0.406][c]) / [0.229, 0.224, 0.225][c];
    }
    const output = await session.run({ [session.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, SIDE, SIDE]) });
    const square = output[session.outputNames[0]].data as Float32Array, data = new Float32Array(width * height);
    for (let y = 0; y < height; y++) data.set(square.subarray((y + top) * SIDE + left, (y + top) * SIDE + left + width), y * width);
    return { data, width, height };
  };
}

function encode({ data, width, height }: Pixels) {
  const canvas = new OffscreenCanvas(width, height);
  canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
  return canvas.convertToBlob({ type: 'image/jpeg', quality: 0.86 });
}

const answer = (message: Answer) => postMessage(message);

/** Either the photos of the front, or that of the back with what is known from the front. */
export type Question = { front?: Blob; whole?: Blob } | { back: Blob; known: Pick<Appearance, 'profile' | 'label'> };

onmessage = async ({ data }: MessageEvent<Question & { model: string }>) => {
  let files;
  try { files = await Promise.all([download(new URL(wasmUrl, location.href).href), download(data.model)]); }
  catch { return answer({ failed: 'download' }); }
  answer('ready');
  try {
    const findBottle = await openModel(...files);
    if ('back' in data) {
      const { profile, label } = data.known, image = label && await decode(label.blob).catch(() => undefined);
      const { image: found, ...rest } = await analyseBack(await decode(data.back), findBottle, { profile, label, image });
      return answer({ ...rest, labelBlob: found && await encode(found) });
    }
    const whole = data.whole && await decode(data.whole), close = data.front && await decode(data.front);
    let mask: Mask | undefined;
    const { image, ...rest } = await analyse({ whole, close }, async (photo) => { const found = await findBottle(photo); if (photo === whole) mask = found; return found; });
    const silhouette = whole && mask && rest.profile && findSilhouette(whole, mask), seen = silhouette && readNeck(whole, silhouette, rest);
    if (seen) rest.glass ??= seen.glass;
    const foil = seen?.foil && seen.image && { ...seen.foil, blob: await encode(seen.image) };
    answer({ ...rest, labelBlob: image && await encode(image), foil });
  } catch (error) { answer({ failed: String(error) }); }
};
