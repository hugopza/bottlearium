import type { Line, Quality } from './types.ts';

// Non-blocking photo check. Provisional thresholds, from degraded copies of a few phone photos.
const LIMITS = { light: 50, sharpness: 10, textWidth: 120 };

function measure(image: OffscreenCanvas, lines: Line[]) {
  const sure = lines.filter((line) => line.score > 0.5);
  let box = [image.width * 0.25, image.height * 0.3, image.width * 0.75, image.height * 0.8];
  if (sure.length) {
    box = [
      Math.min(...sure.map((l) => l.x - l.width / 2)), Math.min(...sure.map((l) => l.y - l.height / 2)),
      Math.max(...sure.map((l) => l.x + l.width / 2)), Math.max(...sure.map((l) => l.y + l.height / 2)),
    ].map((value, i) => Math.max(0, Math.min(i % 2 ? image.height : image.width, value)));
  }
  const width = box[2] - box[0], height = box[3] - box[1];
  const W = 300, H = Math.max(3, Math.min(900, Math.round(W * height / width)));
  const context = new OffscreenCanvas(W, H).getContext('2d', { willReadFrequently: true })!;
  context.drawImage(image, box[0], box[1], width, height, 0, 0, W, H);
  const data = context.getImageData(0, 0, W, H).data;
  const lum = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) lum[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
  let sum = 0, squares = 0, count = 0;
  for (let j = 1; j < H - 1; j++) for (let i = 1; i < W - 1; i++) {
    const p = j * W + i, v = 4 * lum[p] - lum[p - 1] - lum[p + 1] - lum[p - W] - lum[p + W];
    sum += v; squares += v * v; count++;
  }
  const light = Math.round(lum.sort()[W * H * 0.9 | 0]);
  return {
    light,
    sharpness: Math.round((squares / count - (sum / count) ** 2) * (230 / Math.max(light, 1)) ** 2),
    textWidth: sure.length ? Math.round(width) : 0,
  };
}

export function assessQuality(image: OffscreenCanvas, lines: Line[]): Quality {
  const m = measure(image, lines);
  const reason = m.light < LIMITS.light ? 'dark' : m.sharpness < LIMITS.sharpness ? 'blurry'
    : !m.textWidth ? 'no-text' : m.textWidth < LIMITS.textWidth ? 'far' : undefined;
  return { ok: !reason, reason, ...m };
}
