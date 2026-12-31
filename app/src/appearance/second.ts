// A label behind is often two: the text, and apart from it the seal of the denomination of origin.
import { clamp, luma, quantile, sample } from './image.ts';
import type { Pixels, Rgb } from './image.ts';
import { heightAt } from './label.ts';
import type { Curve, LabelBox, Strip } from './label.ts';
import { coverOutside } from './shape.ts';
import type { Outlines } from './shape.ts';
import type { Silhouette } from './silhouette.ts';

const COLUMNS = 61, REACH = 0.96; // Seen from side to side, except where the surface turns away.
const NEAR = 0.05, FAR = 0.9, THIN = 0.28, TALL = 1.6; // Glass between the two, and height of the second, in body radii.
const STEP = 16; // Change of colour between glass and a label, even a dark one.

const distance = (a: ArrayLike<number>, b: ArrayLike<number>, i = 0, j = 0) => Math.hypot(a[i] - b[j], a[i + 1] - b[j + 1], a[i + 2] - b[j + 2]);
const columnAt = (i: number) => (i / (COLUMNS - 1) * 2 - 1) * REACH;

/**
 * The other label of the same side, right above or below `main` with glass between them. It may be partly as dark as the
 * glass, so its ends are followed from side to side by any change of colour. Nothing unless both are clear.
 */
export function findSecond(strip: Strip, main: LabelBox, seen: [number, number]): LabelBox | undefined {
  return search(strip, main, seen, 1) ?? search(strip, main, seen, -1);
}

function search(strip: Strip, main: LabelBox, [from, to]: [number, number], side: 1 | -1): LabelBox | undefined {
  const edge = side > 0 ? main.bottom : main.top, px = 1 / strip.scale;
  // Seen from near, level lines hang more the further they are from the middle of the photo.
  const rate = (main.bottom.sag - main.top.sag) / (main.bottom.v - main.top.v);
  const curveAt = (d: number, sag = 0, slope = 0): Curve => ({ v: edge.v + side * d, sag: edge.sag + side * rate * d + sag, slope: edge.slope + slope, bend: edge.bend });
  const limit = side > 0 ? to - edge.v : edge.v - from, rows = Math.floor((Math.min(FAR + TALL, limit) - 0.02) * strip.scale);
  if (rows < (NEAR + THIN + 0.1) * strip.scale) return;

  /** Colours along a curve, column by column. */
  const line = (curve: Curve, shift = 0) => {
    const out = new Float32Array(COLUMNS * 3);
    for (let i = 0; i < COLUMNS; i++) {
      const u = columnAt(i), x = Math.round((u + (strip.width - 1) / 2 / strip.scale) * strip.scale);
      const y = Math.min(strip.height - 1, Math.max(0, Math.round((heightAt(curve, u) + shift - strip.top) * strip.scale)));
      for (let k = 0; k < 3; k++) out[i * 3 + k] = strip.data[(y * strip.width + x) * 3 + k];
    }
    return out;
  };
  const patch = Array.from({ length: rows }, (_, y) => line(curveAt(y * px)));
  /** Mean of a few rows. */
  const mean = (y: number, count: number) => {
    const out = new Float32Array(COLUMNS * 3);
    for (let j = 0; j < count; j++) { const row = patch[Math.min(rows - 1, Math.max(0, y + j))]; for (let i = 0; i < out.length; i++) out[i] += row[i] / count; }
    return out;
  };
  /** In how many columns the colour changes at this height, give or take two pixels. */
  const changes = Array.from({ length: rows }, (_, y) => {
    const above = mean(y - 6, 4), below = mean(y + 3, 4);
    return Array.from({ length: COLUMNS }, (_, i) => distance(above, below, i * 3, i * 3));
  });
  const share = changes.map((_, y) => {
    let many = 0;
    for (let i = 0; i < COLUMNS; i++) if (Math.max(...[-3, -2, -1, 0, 1, 2, 3].map((j) => changes[y + j]?.[i] ?? 0)) > STEP) many++;
    return many / COLUMNS;
  });
  const strength = changes.map((row) => row.reduce((sum, value) => sum + Math.min(value, 90), 0) / COLUMNS);
  const peaks = [...strength.keys()].filter((y) => share[y] > 0.6 && y > NEAR * strip.scale && y < rows - 6
    && strength.slice(Math.max(0, y - 6), y + 7).every((value) => value <= strength[y]));

  const middle = (a: number, b: number) => {
    const colours = patch.slice(a, Math.max(a + 1, b)), out = new Float32Array(COLUMNS * 3);
    for (let i = 0; i < out.length; i++) out[i] = quantile(colours.map((row) => row[i]), 0.5);
    return out;
  };
  let best: { first: number; last: number; score: number } | undefined;
  for (const first of peaks) {
    if (first > FAR * strip.scale) break;
    // Right before it there is nothing but glass.
    const plain = [...share.keys()].reverse().find((y) => y < first - 8 && y >= 6 && share.slice(y - 6, y + 1).every((value, i) => value < 0.7 && strength[y - 6 + i] < strength[first] * 0.4));
    if (plain === undefined || first - plain > 24) continue;
    const before = middle(plain - 6, plain + 1);
    // The paper of the main label again: a band printed on a carton, and no glass.
    let paper = 0;
    for (let i = 0; i < COLUMNS; i++) if (distance(before, main.paper, i * 3) < 60) paper++;
    if (paper > COLUMNS * 0.4) continue;
    for (const last of peaks) {
      const tall = (last - first) * px;
      if (tall < THIN || tall > TALL || last + 14 > rows) continue;
      const after = middle(last + 10, Math.min(rows, last + 10 + Math.round(0.12 * strip.scale))), inside = middle(first + 5, last - 4);
      let other = 0, same = 0, bright = 0;
      for (let i = 0; i < COLUMNS; i++) {
        const apart = Math.min(distance(inside, before, i * 3, i * 3), distance(inside, after, i * 3, i * 3));
        if (apart > STEP) other++;
        if (apart > 60) bright++;
        // The same glass on both sides, brighter or darker.
        const a: Rgb = [before[i * 3], before[i * 3 + 1], before[i * 3 + 2]], b: Rgb = [after[i * 3], after[i * 3 + 1], after[i * 3 + 2]], light = luma(...a) - luma(...b);
        if (Math.hypot(a[0] - b[0] - light, a[1] - b[1] - light, a[2] - b[2] - light, light * 0.6) < 55) same++;
      }
      if (other < COLUMNS * 0.6 || bright < COLUMNS * 0.45 || same < COLUMNS * 0.7) continue;
      const score = share[first] + share[last] + (strength[first] + strength[last]) / 60;
      if (!best || score > best.score) best = { first, last, score };
    }
    if (best) break;
  }
  if (!best) return;

  /** Tilts and bends the edge until the change of colour is firmest all along it, and then follows the paper. */
  const settle = (at: number): Curve => {
    const start = at * px;
    let curve = curveAt(start), most = -1;
    for (let v = -5; v <= 5; v++) for (let sag = -4; sag <= 4; sag++) for (let slope = -4; slope <= 4; slope++) {
      const tried = curveAt(start + v * px, sag * 0.02, slope * 0.012), above = line(tried, -3 * px), below = line(tried, 3 * px);
      let sum = 0;
      for (let i = 0; i < COLUMNS; i++) sum += Math.min(90, distance(above, below, i * 3, i * 3));
      if (sum > most) { most = sum; curve = tried; }
    }
    const shifts: (number | undefined)[] = Array.from({ length: COLUMNS }, () => undefined), steps = new Array<number>(COLUMNS).fill(STEP);
    for (let d = -5; d <= 5; d++) {
      const above = line(curve, (d - 2) * px), below = line(curve, (d + 2) * px);
      for (let i = 0; i < COLUMNS; i++) { const step = distance(above, below, i * 3, i * 3); if (step > steps[i]) { steps[i] = step; shifts[i] = d * px; } }
    }
    const known = shifts.filter((value) => value !== undefined);
    if (known.length < COLUMNS / 2) return curve;
    const usual = quantile(known, 0.5), steady = shifts.map((_, i) => { const near = shifts.slice(Math.max(0, i - 4), i + 5).filter((value) => value !== undefined); return near.length > 2 ? quantile(near, 0.5) : usual; });
    // `bend` goes from -1 to 1, a little further than the columns.
    return { ...curve, bend: Array.from({ length: 41 }, (_, i) => (edge.bend?.[i] ?? 0) + steady[Math.min(COLUMNS - 1, Math.max(0, Math.round(((i / 40 * 2 - 1) / REACH + 1) / 2 * (COLUMNS - 1))))]) };
  };
  const [upper, lower] = side > 0 ? [best.first, best.last] : [best.last, best.first], top = settle(upper), bottom = settle(lower);
  if (bottom.v - top.v < THIN) return;

  // How far it goes to each side: the columns that are not like the glass above and below them.
  const between = (f: number): Curve => ({ v: top.v + (bottom.v - top.v) * f, sag: top.sag + (bottom.sag - top.sag) * f, slope: top.slope + (bottom.slope - top.slope) * f });
  const inner = [0.08, 0.2, 0.32, 0.44, 0.56, 0.68, 0.8, 0.92].map((f) => line(between(f)));
  const outer = [[-0.12, -0.07], [0.07, 0.12]].map((shifts, end) => shifts.map((shift) => line(end ? bottom : top, shift)));
  const label = Array.from({ length: COLUMNS }, (_, i) => inner.filter((row) => outer.every((rows) => rows.every((glass) => distance(row, glass, i * 3, i * 3) > STEP))).length >= 4);
  const reach = (step: 1 | -1) => {
    let last = (COLUMNS - 1) / 2;
    for (let i = last, gap = 0; i >= 0 && i < COLUMNS && gap < 4; i += step) if (label[i]) { last = i; gap = 0; } else gap++;
    return last;
  };
  const left = reach(-1), right = reach(1);
  if ((right - left) / (COLUMNS - 1) < 0.35) return;
  const side_ = (i: number) => ({ u: columnAt(i), lean: 0, open: i <= 0 || i >= COLUMNS - 1 });
  const paper = [0, 1, 2].map((k) => quantile(inner.flatMap((row) => Array.from({ length: right - left + 1 }, (_, i) => row[(left + i) * 3 + k])), 0.6)) as Rgb;
  return { top, bottom, left: side_(left), right: side_(right), score: best.score, paper };
}

export type Piece = { box: LabelBox; arc: number; /** As it was unrolled. */ image: Pixels; /** Clean, and what was cut off it. */ done: { image: Pixels; outline?: Outlines; left: number; top: number } };

/**
 * One picture with every label at its place, and glass outside their outlines. `near` is how much bigger than its sides
 * the front of the bottle looks from this close, and `bottom` where the lowest ends, level with the sides.
 */
export function joined(pieces: Piece[]): { image: Pixels; outline?: Outlines; arc: number; near: number; bottom: number } {
  const [{ box, arc, image, done }] = pieces, scale = image.width / arc, tall = box.bottom.v - box.top.v;
  const near = clamp((tall - box.bottom.sag + box.top.sag) / tall, 0.75, 1), level = ({ v, sag }: Curve) => v - sag;
  const placed = pieces.map((piece) => {
    const zoom = scale * piece.arc / piece.image.width, middle = (Math.asin(clamp(piece.box.left.u, -1, 1)) + Math.asin(clamp(piece.box.right.u, -1, 1))) / 2;
    // From the first label up or down, as far as it is where the paper meets the sides.
    const from = piece.box === box ? 0 : piece.box.top.v > box.top.v
      ? image.height + (level(piece.box.top) - level(box.bottom)) / near * scale
      : -(level(box.top) - level(piece.box.bottom)) / near * scale - piece.image.height * zoom;
    return { ...piece.done, zoom, x: (middle - piece.arc / 2) * scale + piece.done.left * zoom, y: from + piece.done.top * zoom };
  });
  const bottom = Math.max(...pieces.map((piece) => level(piece.box.bottom)));
  if (pieces.length < 2) return { image: done.image, outline: done.outline, arc: arc * done.image.width / image.width, near, bottom };
  const x0 = Math.min(...placed.map(({ x }) => x)), x1 = Math.max(...placed.map(({ x, zoom, image }) => x + image.width * zoom));
  const y0 = Math.min(...placed.map(({ y }) => y)), y1 = Math.max(...placed.map(({ y, zoom, image }) => y + image.height * zoom));
  const width = Math.round(x1 - x0), height = Math.round(y1 - y0), out: Pixels = { data: new Uint8ClampedArray(width * height * 4), width, height }, color = [0, 0, 0];
  const outline: Outlines = [];
  for (const { image: from, outline: own, zoom, x, y } of placed) {
    const left = x - x0, top = y - y0;
    for (let j = Math.max(0, Math.round(top)); j < Math.min(height, Math.round(top + from.height * zoom)); j++) for (let i = Math.max(0, Math.round(left)); i < Math.min(width, Math.round(left + from.width * zoom)); i++) {
      sample(from, (i + 0.5 - left) / zoom - 0.5, (j + 0.5 - top) / zoom - 0.5, color);
      const p = (j * width + i) * 4;
      for (let k = 0; k < 3; k++) out.data[p + k] = color[k];
      out.data[p + 3] = 255;
    }
    for (const shape of own ?? [[[0, 0], [1, 0], [1, 1], [0, 1]]]) outline.push(shape.map(([a, b]) =>
      [+clamp((left + a * from.width * zoom) / width, 0, 1).toFixed(4), +clamp((top + b * from.height * zoom) / height, 0, 1).toFixed(4)]));
  }
  coverOutside(out, outline);
  return { image: out, outline, arc: width / scale, near, bottom };
}

/** Where the base is, in `v`, by laying the shoulder of this photo over that of the whole bottle. */
export function heightByShoulder({ frame, widths, step }: Silhouette, profile: [number, number][]): number | undefined {
  const most = Math.max(...profile.map(([, radius]) => radius)), bases: number[] = [];
  const body = widths.findIndex((value, i) => value > 0.965 && widths.slice(i, i + 20).every((next) => next > 0.92));
  if (body < 0) return;
  for (const radius of [0.92, 0.87, 0.82, 0.77, 0.72, 0.67, 0.62]) {
    let i = body;
    while (i >= 0 && widths[i] > radius) i--;
    // The outline of the mask is not to be trusted at the very edge of the photo.
    if (i < 6) break;
    const at = profile.findIndex(([, value], k) => k > 0 && profile[k - 1][1] >= radius * most && value < radius * most && profile[k][0] > 0.3);
    if (at < 0) continue;
    const [[h0, r0], [h1, r1]] = [profile[at - 1], profile[at]], height = h0 + (h1 - h0) * (r0 - radius * most) / (r0 - r1);
    bases.push(frame.top + i * step + height / most);
  }
  if (bases.length < 3 || Math.max(...bases) - Math.min(...bases) > 0.4) return;
  return quantile(bases, 0.5);
}
