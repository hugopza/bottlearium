// PP-OCRv5 mobile detection + recognition directly on onnxruntime-web (WASM only, no OpenCV).
import * as ort from 'onnxruntime-web/wasm';
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import { bands, halve, strip } from './bands.ts';
import type { Band } from './bands.ts';
import { extractLabel } from './fields.ts';
import { assessQuality } from './quality.ts';
import type { Pixels } from '../appearance/image.ts';
import type { Known, Line, ReadErrorCode, Reading } from './types.ts';

const MAX_SIDE = 1600;
const DET_SIDE = 1280;
// Below this score a short line is looked at again, with other margins and wider letters. In a paragraph one word matters little.
const UNSURE = 0.92, SHORT = 14, AGAIN = 8;

const failure = (code: ReadErrorCode, message: string) => Object.assign(new Error(message), { code });

async function download(urls: string[]) {
  let cache: Cache | undefined;
  try { cache = await caches.open('label-reader-v1'); } catch { /* No cache outside https or localhost. */ }
  return Promise.all(urls.map(async (url) => {
    const hit = await cache?.match(url);
    if (hit) return new Uint8Array(await hit.arrayBuffer());
    const response = await fetch(url);
    // A missing file may come back as the app's own page.
    if (!response.ok || response.headers.get('content-type')?.includes('text/html')) {
      throw failure('model', `Cannot load ${url} (${response.status})`);
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    await cache?.put(url, new Response(bytes)).catch(() => {});
    return bytes;
  }));
}

const canvas = (width: number, height: number) => new OffscreenCanvas(Math.max(1, Math.round(width)), Math.max(1, Math.round(height)));
const context = (target: OffscreenCanvas) => target.getContext('2d', { willReadFrequently: true })!;

const pixels = (source: OffscreenCanvas): Pixels => context(source).getImageData(0, 0, source.width, source.height);

// RGBA pixels to an NCHW float tensor in BGR order, as the Paddle models expect.
function tensor(source: Pixels, mean: number[], std: number[], width = source.width) {
  const { data } = source;
  const size = width * source.height;
  const out = new Float32Array(3 * size);
  for (let y = 0; y < source.height; y++) for (let x = 0; x < source.width; x++) {
    const p = (y * source.width + x) * 4, q = y * width + x;
    for (let k = 0; k < 3; k++) out[k * size + q] = (data[p + 2 - k] / 255 - mean[k]) / std[k];
  }
  return new ort.Tensor('float32', out, [1, 3, source.height, width]);
}

async function read({ blob, modelsUrl, known }: { blob: Blob; modelsUrl: string; known: Known }): Promise<Reading> {
  let bitmap: ImageBitmap;
  try { bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' }); }
  catch { throw failure('image', 'Cannot decode the photo'); }
  const k = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const image = canvas(bitmap.width * k, bitmap.height * k);
  context(image).drawImage(bitmap, 0, 0, image.width, image.height);
  bitmap.close();

  const [wasm, detBytes, recBytes, dictBytes] = await download(
    [new URL(wasmUrl, location.href).href, ...['det.onnx', 'rec.onnx', 'dict.json'].map((file) => modelsUrl + file)]);
  ort.env.wasm.wasmBinary = wasm;
  ort.env.wasm.numThreads = crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
  const options: ort.InferenceSession.SessionOptions = { executionProviders: ['wasm'], logSeverityLevel: 3 };
  const det = await ort.InferenceSession.create(detBytes, options);
  const rec = await ort.InferenceSession.create(recBytes, options);
  const chars = ['', ...JSON.parse(new TextDecoder().decode(dictBytes)) as string[], ' '];

  const s = Math.min(2.5, DET_SIDE / Math.max(image.width, image.height));
  const scaled = canvas(Math.ceil(image.width * s / 32) * 32, Math.ceil(image.height * s / 32) * 32);
  context(scaled).drawImage(image, 0, 0, image.width * s, image.height * s);
  const map = (await det.run({ [det.inputNames[0]]: tensor(pixels(scaled), [0.485, 0.456, 0.406], [0.229, 0.224, 0.225]) }))[det.outputNames[0]];

  const sizes = [pixels(image)];
  while (sizes.length < 4) sizes.push(halve(sizes[sizes.length - 1]));

  async function recognise(crop: Pixels) {
    const out = (await rec.run({ [rec.inputNames[0]]: tensor(crop, [0.5, 0.5, 0.5], [0.5, 0.5, 0.5], Math.max(320, crop.width)) }))[rec.outputNames[0]];
    const [, steps, classes] = out.dims, data = out.data as Float32Array;
    let text = '', sum = 0, count = 0, last = 0;
    for (let t = 0; t < steps; t++) {
      let best = 0;
      for (let c = 1; c < classes; c++) if (data[t * classes + c] > data[t * classes + best]) best = c;
      if (best && best !== last) { text += chars[best]; sum += data[t * classes + best]; count++; }
      last = best;
    }
    return { text: text.trim(), score: count ? sum / count : 0 };
  }

  const found: { band: Band; text: string; score: number }[] = [];
  for (const band of bands(map.data as Float32Array, scaled.width, scaled.height, s)) found.push({ band, ...await recognise(strip(sizes, band)) });
  // The surest reading of the same line stays. The biggest lines go first, and there is an end to it.
  for (const line of found.filter(({ band, text, score }) => text && score > 0.3 && score < UNSURE && band.h > 10 && band.w < SHORT * band.h).slice(0, AGAIN)) {
    const { band } = line, whole = line.text.length;
    for (const [tall, wide, stretch] of [[1.2, 0.3, 1], [1, 0.5, 1.3], [0.88, 0.3, 1.15]]) {
      const again = await recognise(strip(sizes, { ...band, h: band.h * tall, w: band.w + wide * band.h }, { stretch }));
      if (again.score > line.score && again.text.length >= whole * 0.8) Object.assign(line, again);
      if (line.score >= UNSURE) break;
    }
  }
  const lines: Line[] = found.filter(({ text }) => text).map(({ band, text, score }) => ({ text, score, x: band.cx, y: band.cy, width: band.w, height: band.h, angle: band.angle }));
  lines.sort((a, b) => a.y - b.y || a.x - b.x);
  await det.release();
  await rec.release();
  return { ...extractLabel(lines, known), lines, quality: assessQuality(image, lines) };
}

onmessage = async ({ data }) => {
  try { postMessage({ result: await read(data) }); }
  catch (error) {
    const { code = 'failed', message = String(error) } = error as { code?: ReadErrorCode; message?: string };
    postMessage({ error: { code, message } });
  }
};
