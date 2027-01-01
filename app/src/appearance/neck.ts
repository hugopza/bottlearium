// The foil of a bottle of sparkling wine, from the front: where it really ends, its colours, and what is printed on it.
import type { Appearance, NeckPicture } from '../model.ts';
import { topOf } from '../tops.ts';
import { distinct } from './colours.ts';
import { clamp, hex, luma, quantile, sample } from './image.ts';
import type { Pixels, Rgb } from './image.ts';
import { toPhoto } from './silhouette.ts';
import type { Silhouette } from './silhouette.ts';

/** `glass` is that of the shoulder, which shows even when the label is not found. `foil` comes without its pixels. */
export type Neck = { glass?: string; foil?: Omit<NeckPicture, 'id' | 'blob'>; image?: Pixels };

const HANG = 0.1; // As in the rest of the reading.
const ARC = 2.5, COLUMNS = 49, STEP = 0.02; // Radians seen from the front; the grid in which the edge of the foil is looked for.
const apart = (a: ArrayLike<number>, b: ArrayLike<number>) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const middle = (pixels: Rgb[], q = 0.5) => [0, 1, 2].map((k) => quantile(pixels.map((pixel) => pixel[k]), q)) as Rgb;

/** Nothing to add unless it is such a bottle, whole and seen clearly. */
export function readNeck(photo: Pixels, { frame, widths, step, seen, body }: Silhouette, { profile, label }: { profile?: Appearance['profile']; label?: { top: number } }): Neck | undefined {
  if (!profile || !seen.top || !seen.base) return;
  const base = frame.base - HANG, tall = base - frame.top, fraction = (v: number) => +clamp((base - v) / tall, 0, 1).toFixed(4);
  const shape = topOf(profile.map(([h, r]): [number, number] => [(1 - h) * tall, r * tall]).reverse(), 1);
  if (shape === 'plain') return;
  const wide = (v: number) => widths[clamp(Math.round((v - frame.top) / step), 0, widths.length - 1)];
  const color = [0, 0, 0], at = (angle: number, v: number): Rgb => { sample(photo, ...toPhoto(frame, Math.sin(angle) * wide(v), v), color); return [color[0], color[1], color[2]]; };

  // A grid of the neck and the shoulder, down to the label.
  const limit = Math.min(label ? base - label.top * tall - 0.12 : Infinity, body[0] + 0.6, frame.top + 4.2), rows = Math.floor((limit - frame.top) / STEP);
  if (rows < 90) return;
  const grid = Array.from({ length: rows }, (_, i) => Array.from({ length: COLUMNS }, (_, j) => at(ARC * (j / (COLUMNS - 1) - 0.5), frame.top + i * STEP)));
  const column = (j: number, from: number, to: number) => middle(grid.slice(from, to).map((row) => row[j]));
  // The glass of each column: it has its own reflections, which go up and down.
  const glass = Array.from({ length: COLUMNS }, (_, j) => column(j, rows - 18, rows));
  const head = middle(grid.slice(8, 24).flatMap((row) => row.slice(12, 37))), skirt = middle(grid.slice(60, 85).flatMap((row) => row.slice(12, 37))), mirror = middle(glass.slice(12, 37));
  const tint = distinct(mirror) ? { glass: hex(mirror) } : {};
  const open = shape === 'open' || (apart(head, mirror) < 40 && apart(skirt, head) > 60);

  // The edge that best leaves the glass below and the foil above. Both halves are looked at together: a shine or a hand is only on one.
  const first = open ? 20 : 55, half = (COLUMNS + 1) / 2, lines = rows + 1, cost = new Float32Array(lines * half), before = new Int16Array(lines * half);
  for (let j = 0; j < COLUMNS; j++) {
    const k = Math.abs(j - (half - 1));
    let sum = 0;
    for (let i = rows; i >= 0; i--) {
      if (i < rows) sum += clamp((apart(grid[i][j], glass[j]) - 16) / 30, 0, 1) - 0.35;
      const y = clamp(i, 4, rows - 4), edge = Math.min(apart(grid[y - 3][j], grid[y + 2][j]), apart(grid[y - 4][j], grid[y + 3][j]));
      cost[k * lines + i] += (i < first || i > rows - 6 ? 50 : 0) + sum - Math.min(4, edge / 15);
    }
  }
  for (let j = half - 2; j >= 0; j--) for (let i = 0; i <= rows; i++) { // From the sides to the middle.
    let best = Infinity;
    for (let d = -4; d <= 4; d++) {
      const p = i + d, value = p < 0 || p > rows ? Infinity : cost[(j + 1) * lines + p] + 0.9 * Math.abs(d);
      if (value < best) { best = value; before[j * lines + i] = p; }
    }
    cost[j * lines + i] += best;
  }
  const final = cost.subarray(0, lines), line: number[] = [];
  for (let j = 0, i = final.indexOf(Math.min(...final)); j < half; j++) { line[half - 1 - j] = line[half - 1 + j] = i; i = before[j * lines + i]; }
  const near = (j: number, from: number, to: number) => column(j, clamp(from, 0, rows - 2), clamp(to, 2, rows)), change = line.map((i, j) => apart(near(j, i - 8, i - 1), near(j, i + 2, i + 9)));
  const like = line.map((i, j) => apart(near(j, i + 3, i + 15), glass[j]));
  // A real edge changes the colour all along, and below it there is only glass.
  if (quantile(change, 0.25) < 21 || quantile(change, 0.5) < 32 || quantile(like, 0.75) > 45) return tint;

  // What is left on an open bottle starts under the glass of its mouth.
  const from = open ? Math.max(0, grid.findIndex((row, i) => i > 10 && apart(middle(row.slice(12, 37)), mirror) > 45)) : 0, to = Math.max(...line);
  if (to - from < 30) return tint;
  // The neck shines in upright stripes: each column loses the light it has over what is usual at its height. Letters take less than half of any of them.
  const light = grid.slice(0, to).map((row) => row.map((color) => luma(...color))), slabs = Math.max(2, Math.round((to - from) / 30));
  const gains = Array.from({ length: slabs }, (_, k) => {
    const centre = from + (to - from) * (k + 0.5) / slabs, near = light.slice(Math.max(from, Math.round(centre - 24)), Math.round(centre + 24));
    const columns = Array.from({ length: COLUMNS }, (_, j) => quantile(near.map((row) => row[j]), 0.6)), usual = quantile(columns, 0.5);
    const calm = columns.map((_, j) => { const some = columns.slice(Math.max(0, j - 1), j + 2); return some.reduce((a, b) => a + b) / some.length; });
    return calm.map((value) => clamp(((usual + 12) / (value + 12)) ** 0.85, 0.5, 2));
  });
  const gain = (x: number, y: number) => {
    const k = clamp(y * slabs - 0.5, 0, slabs - 1.001), j = clamp(x * (COLUMNS - 1), 0, COLUMNS - 1.001), a = Math.floor(k), b = Math.floor(j), t = k - a, u = j - b;
    return (gains[a][b] * (1 - u) + gains[a][b + 1] * u) * (1 - t) + (gains[a + 1][b] * (1 - u) + gains[a + 1][b + 1] * u) * t;
  };
  const size = ARC * quantile(widths.slice(from, to), 0.5) * frame.radius, tallest = (to - from) * STEP * frame.radius, k = Math.min(1, 320 / size, 900 / tallest);
  const width = Math.round(size * k), height = Math.round(tallest * k), image: Pixels = { data: new Uint8ClampedArray(width * height * 4), width, height };
  if (width < 40) return tint;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const [u, v] = [(x + 0.5) / width, (y + 0.5) / height], color = at(ARC * (u - 0.5), frame.top + (from + (to - from) * v) * STEP), p = (y * width + x) * 4, g = gain(u, v);
    for (let c = 0; c < 3; c++) image.data[p + c] = color[c] * g;
    image.data[p + 3] = 255;
  }
  const place = (i: number) => fraction(frame.top + i * STEP), colours: [number, string][] = [];
  for (let n = 15; n >= 0; n--) { // From the base up.
    const first = Math.floor(height * n / 16), pixels: Rgb[] = [];
    for (let y = first; y < height * (n + 1) / 16; y += 2) for (let x = Math.round(width * 0.08); x < width * 0.92; x += 2) {
      // They are for the sides and the back, not for what is printed in the middle. Under the edge there is glass.
      if (Math.abs(x / width - 0.5) < 0.2 || from + (to - from) * y / height > line[Math.round(x / width * (COLUMNS - 1))] - 2) continue;
      const p = (y * width + x) * 4; pixels.push([image.data[p], image.data[p + 1], image.data[p + 2]]);
    }
    if (pixels.length > 20) colours.push([place(from + (to - from) * (n + 0.5) / 16), hex(middle(pixels))]);
  }
  const even = line.map((_, j) => quantile(line.slice(Math.max(0, j - 1), j + 2), 0.5));
  return { ...tint, ...(colours.length > 3 && { foil: { bottom: place(to), top: place(from), edge: even.map(place), colours }, image }) };
}
