// PP-OCRv5 mobile detection + recognition directly on onnxruntime-web (WASM only, no OpenCV).
import * as ort from 'onnxruntime-web/wasm';
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import { extractFields } from './fields.ts';
import { assessQuality } from './quality.ts';
import type { Known, Line, ReadErrorCode, Reading } from './types.ts';

const MAX_SIDE = 1600;
const DET_SIDE = 1280;
type Box = { cx: number; cy: number; w: number; h: number; angle: number };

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

// RGBA canvas to an NCHW float tensor in BGR order, as the Paddle models expect.
function tensor(source: OffscreenCanvas, mean: number[], std: number[], width = source.width) {
  const data = context(source).getImageData(0, 0, source.width, source.height).data;
  const size = width * source.height;
  const out = new Float32Array(3 * size);
  for (let y = 0; y < source.height; y++) for (let x = 0; x < source.width; x++) {
    const p = (y * source.width + x) * 4, q = y * width + x;
    for (let k = 0; k < 3; k++) out[k * size + q] = (data[p + 2 - k] / 255 - mean[k]) / std[k];
  }
  return new ort.Tensor('float32', out, [1, 3, source.height, width]);
}

// Text regions: connected blobs of the probability map, each as a rotated rectangle.
function boxes(prob: Float32Array, width: number, height: number, scale: number) {
  const seen = new Uint8Array(width * height);
  const found: Box[] = [];
  for (let start = 0; start < width * height; start++) {
    if (seen[start] || prob[start] <= 0.3) continue;
    const blob = [start];
    seen[start] = 1;
    for (let j = 0; j < blob.length; j++) {
      const p = blob[j], x = p % width;
      for (const n of [p - width, p + width, x ? p - 1 : -1, x < width - 1 ? p + 1 : -1]) {
        if (n >= 0 && n < width * height && !seen[n] && prob[n] > 0.3) { seen[n] = 1; blob.push(n); }
      }
    }
    if (blob.length < 12) continue;
    let mx = 0, my = 0, score = 0;
    for (const p of blob) { mx += p % width; my += p / width | 0; score += prob[p]; }
    if (score / blob.length < 0.6) continue;
    mx /= blob.length;
    my /= blob.length;
    let a = 0, b = 0, c = 0;
    for (const p of blob) { const x = p % width - mx, y = (p / width | 0) - my; a += x * x; b += x * y; c += y * y; }
    let angle = 0.5 * Math.atan2(2 * b, a - c);
    if (Math.abs(angle) > 1.2) angle = 0;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
    for (const p of blob) {
      const x = p % width - mx, y = (p / width | 0) - my, u = x * cos + y * sin, v = y * cos - x * sin;
      u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
    }
    const w = u1 - u0 + 1, h = v1 - v0 + 1, grow = w * h * 1.5 / (2 * (w + h)), cu = (u0 + u1) / 2, cv = (v0 + v1) / 2;
    found.push({
      cx: (mx + cu * cos - cv * sin) / scale, cy: (my + cu * sin + cv * cos) / scale,
      w: (w + 2 * grow) / scale, h: (h + 2 * grow) / scale, angle,
    });
  }
  return found.sort((a, b) => b.w * b.h - a.w * a.h).slice(0, 60);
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
  const map = (await det.run({ [det.inputNames[0]]: tensor(scaled, [0.485, 0.456, 0.406], [0.229, 0.224, 0.225]) }))[det.outputNames[0]];

  const lines: Line[] = [];
  for (const box of boxes(map.data as Float32Array, scaled.width, scaled.height, s)) {
    const z = 48 / box.h, width = Math.min(1600, Math.ceil(box.w * z)), crop = canvas(width, 48), x = context(crop);
    x.translate(width / 2, 24);
    x.scale(z, z);
    x.rotate(-box.angle);
    x.translate(-box.cx, -box.cy);
    x.drawImage(image, 0, 0);
    const input = tensor(crop, [0.5, 0.5, 0.5], [0.5, 0.5, 0.5], Math.max(320, width));
    const out = (await rec.run({ [rec.inputNames[0]]: input }))[rec.outputNames[0]];
    const [, steps, classes] = out.dims;
    const data = out.data as Float32Array;
    let text = '', sum = 0, count = 0, last = 0;
    for (let t = 0; t < steps; t++) {
      let best = 0;
      for (let c = 1; c < classes; c++) if (data[t * classes + c] > data[t * classes + best]) best = c;
      if (best && best !== last) { text += chars[best]; sum += data[t * classes + best]; count++; }
      last = best;
    }
    if (text.trim()) lines.push({ text: text.trim(), score: sum / count, x: box.cx, y: box.cy, width: box.w, height: box.h });
  }
  lines.sort((a, b) => a.y - b.y || a.x - b.x);
  await det.release();
  await rec.release();
  return { fields: extractFields(lines, known), lines, quality: assessQuality(image, lines) };
}

onmessage = async ({ data }) => {
  try { postMessage({ result: await read(data) }); }
  catch (error) {
    const { code = 'failed', message = String(error) } = error as { code?: ReadErrorCode; message?: string };
    postMessage({ error: { code, message } });
  }
};
