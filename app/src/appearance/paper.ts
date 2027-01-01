// Where the paper behind is, when its edges alone do not say it: seen from very near, in little light or with a second label cut off.
import { clamp, luma, quantile } from './image.ts';
import type { Pixels, Rgb } from './image.ts';
import { heightAt } from './label.ts';
import type { Curve, LabelBox, Strip } from './label.ts';

const COLUMNS = 97, REACH = 0.96, ROW = 0.02; // Seen from side to side, except where the surface turns away; heights in body radii.
const columnAt = (i: number) => (i / (COLUMNS - 1) * 2 - 1) * REACH;

/** How level lines bend at each height: seen from near, they hang more the further they are from the middle of the photo. */
export type Bend = (v: number) => Curve;

/** One or two levels of paper; `cut` when it goes on past the end of the photo. */
export type Band = { box: LabelBox; cut: { top: boolean; bottom: boolean } };

function rowsOf(strip: Strip, [from, to]: [number, number], bend: Bend, step = ROW, each = 1, radius?: (v: number) => number) {
  const count = Math.max(1, Math.floor((to - from) / step)), columns = Math.ceil(COLUMNS / each), out = new Float32Array(count * columns * 3);
  for (let y = 0; y < count; y++) {
    const curve = bend(from + (y + 0.5) * step);
    for (let i = 0; i < columns; i++) {
      const u = columnAt(i * each), v = heightAt(curve, u), across = radius ? u * radius(v) : u;
      const x = Math.round((across + (strip.width - 1) / 2 / strip.scale) * strip.scale);
      const at = clamp(Math.round((v - strip.top) * strip.scale), 0, strip.height - 1);
      for (let k = 0; k < 3; k++) out[(y * columns + i) * 3 + k] = strip.data[(at * strip.width + x) * 3 + k];
    }
  }
  return { data: out, count, columns };
}

/** The bend that makes lines of text and edges level: then the rows differ most from one to the next. */
export function findBend(strip: Strip, seen: [number, number], middle: number): Bend {
  const make = (rate: number, sag: number, slope: number): Bend => (v) => ({ v, sag: clamp(sag + rate * (v - middle), -0.45, 0.45), slope });
  let best = make(0.11, 0, 0), most = -1;
  for (const rate of [0.05, 0.08, 0.11, 0.14, 0.17]) for (let sag = -3; sag <= 3; sag++) for (let slope = -4; slope <= 4; slope++) {
    const bend = make(rate, sag * 0.04, slope * 0.015), { data, count, columns } = rowsOf(strip, seen, bend, 0.025, 4);
    let sum = 0;
    for (let half = 0; half < 2; half++) {
      // Both halves together: a change counts when it happens at the same height on the two.
      let last: number | undefined;
      for (let y = 0; y < count; y++) {
        let light = 0;
        for (let i = half; i < columns; i += 2) { const p = (y * columns + i) * 3; light += luma(data[p], data[p + 1], data[p + 2]); }
        light /= columns / 2;
        if (last !== undefined) sum += Math.min(40, Math.abs(light - last)) ** 1.5;
        last = light;
      }
    }
    sum *= 1 - 0.02 * Math.abs(sag) - 0.01 * Math.abs(slope);
    if (sum > most) { most = sum; best = bend; }
  }
  return best;
}

/** The light that best parts paper from glass, and how far apart they are. */
function threshold(values: Float32Array) {
  const bins = new Float64Array(64);
  for (const value of values) bins[clamp(value >> 2, 0, 63)]++;
  const all = values.length, sum = bins.reduce((total, many, i) => total + many * i, 0);
  let below = 0, part = 0, best = 0, at = 32, apart = 0;
  for (let i = 0; i < 63; i++) {
    below += bins[i]; part += bins[i] * i;
    if (!below || below === all) continue;
    const low = part / below, high = (sum - part) / (all - below), spread = below * (all - below) * (high - low) ** 2;
    if (spread > best) { best = spread; at = i + 1; apart = (high - low) * 4; }
  }
  return { at: at * 4, apart };
}

/** The most, or the least, within `reach` along one direction. */
function spread(from: Float32Array, reach: number, step: number, line: number, count: number, other: number, pick: (a: number, b: number) => number) {
  const out = new Float32Array(from.length);
  for (let j = 0; j < other; j++) for (let i = 0; i < count; i++) {
    let value = from[j * line + i * step];
    for (let d = Math.max(0, i - reach); d <= Math.min(count - 1, i + reach); d++) value = pick(value, from[j * line + d * step]);
    out[j * line + i * step] = value;
  }
  return out;
}

/** Lets small dark things, such as letters, disappear into the light around them. */
function close(values: Float32Array, width: number, height: number, across: number, down: number) {
  let out = values;
  for (const pick of [Math.max, Math.min]) {
    out = spread(out, across, 1, width, width, height, pick);
    out = spread(out, down, width, 1, height, width, pick);
  }
  return out;
}

/**
 * Levels of light paper between darker glass, from top to bottom, roughly placed. Nothing when paper and glass cannot be
 * told apart.
 */
export function findPaper(strip: Strip, seen: [number, number], bend: Bend): Band[] {
  const { data, count, columns } = rowsOf(strip, seen, bend), light = new Float32Array(count * columns);
  for (let p = 0; p < light.length; p++) light[p] = luma(data[p * 3], data[p * 3 + 1], data[p * 3 + 2]);
  // Coloured glass lacks one of the three colours even where it shines, and paper in the shade does not.
  const pale = light.map((_, p) => Math.min(data[p * 3], data[p * 3 + 1], data[p * 3 + 2]));
  const closed = close(pale, columns, count, 4, 2), { at, apart } = threshold(closed);
  if (apart < 22) return [];
  // Against the brightest around: part of the paper may be in the shade.
  const around = spread(spread(closed, 20, 1, columns, columns, count, Math.max), 20, columns, 1, count, columns, Math.max);
  const isPaper = (p: number) => closed[p] > Math.min(at, 0.4 * around[p]) && closed[p] > at * 0.5;
  const covered = (y: number, from = 0, to = columns - 1) => { let many = 0; for (let i = from; i <= to; i++) if (isPaper(y * columns + i)) many++; return many / (to - from + 1); };
  const on = Array.from({ length: count }, (_, y) => covered(y, 8, columns - 9) > 0.42);
  const written = (y: number) => {
    let strokes = 0, last = 0;
    for (let i = 10; i < columns - 12; i++) {
      const change = light[y * columns + i + 2] - light[y * columns + i];
      if (Math.abs(change) > 16 && Math.sign(change) !== last) { strokes++; last = Math.sign(change); }
    }
    return strokes > 7;
  };
  let runs: [number, number][] = [];
  for (let y = 0; y < count; y++) {
    if (!on[y]) continue;
    const last = runs.at(-1), gap = last && y - last[1] - 1;
    let print = 0;
    if (last && gap! > 2) for (let j = last[1] + 1; j < y; j++) if (written(j)) print++;
    // A dark band with letters is part of the label; glass has none.
    if (last && (gap! <= 2 || (gap! < 20 && print > gap! * 0.45))) last[1] = y; else runs.push([y, y]);
  }
  runs = runs.filter(([a, b]) => b - a > 8);
  const inRun = (y: number) => runs.some(([a, b]) => y >= a - 2 && y <= b + 2);
  const bands = runs.map(([a, b]) => {
    const rows = Array.from({ length: b - a + 1 }, (_, j) => a + j);
    // The glass right above and below, column by column, where nothing shines on it.
    const beyond = Array.from({ length: count }, (_, y) => y).filter((y) => y > a - 16 && y < b + 16 && !inRun(y));
    const glass = (i: number, from: Float32Array) => beyond.length > 3 ? quantile(beyond.map((y) => from[y * columns + i]), 0.3) : undefined;
    const isLabel = (i: number) => {
      const other = glass(i, closed);
      return rows.filter((y) => isPaper(y * columns + i)).length > rows.length * 0.4
        || (other !== undefined && quantile(rows.map((y) => closed[y * columns + i]), 0.5) > other * 1.4 + 10);
    };
    const reach = (step: 1 | -1) => {
      let edge = columns >> 1;
      for (let i = edge, gap = 0; i >= 0 && i < columns && gap < 8; i += step) if (isLabel(i)) { edge = i; gap = 0; } else gap++;
      return edge;
    };
    return { a, b, rows, beyond, left: reach(-1), right: reach(1), glass };
  }).filter(({ left, right, rows, glass }) => {
    if (right - left < columns * 0.3) return false;
    // White letters right on dark glass are no paper: between them there is still the glass.
    let paper = 0;
    for (let i = left; i <= right; i++) { const other = glass(i, pale); if (other === undefined || quantile(rows.map((y) => pale[y * columns + i]), 0.35) > other * 1.5 + 12) paper++; }
    return paper > (right - left + 1) * 0.5;
  });
  const widest = bands.reduce<typeof bands[number] | undefined>((one, other) => !one || other.b - other.a > one.b - one.a ? other : one, undefined);
  return bands.map(({ a, b, rows, beyond, left, right }) => {
    // Part of a seal is often a dark picture: it goes as far as the label next to it while it is not like the glass.
    const differs = (from: number, to: number) => {
      let other = 0, all = 0;
      for (let i = from; i < to; i++) {
        const own = [0, 1, 2].map((k) => quantile(beyond.map((y) => data[(y * columns + i) * 3 + k]), 0.5));
        for (const y of rows) { all++; if (Math.hypot(...own.map((value, k) => data[(y * columns + i) * 3 + k] - value)) > 16) other++; }
      }
      return all > 0 && other > all * 0.4;
    };
    if (widest && widest.a !== a && beyond.length > 3) {
      if (widest.left < left && differs(widest.left, left)) left = widest.left;
      if (widest.right > right && differs(right + 1, widest.right + 1)) right = widest.right;
    }
    const side = (i: number) => ({ u: columnAt(i), lean: 0, open: i < 2 || i > columns - 3 });
    const paper = [0, 1, 2].map((k) => quantile(Array.from({ length: 200 }, (_, i) => {
      const y = a + Math.floor((b - a) * (0.1 + 0.8 * (i % 20) / 19)), x = left + Math.floor((right - left) * (0.1 + 0.8 * (i / 20 | 0) / 9));
      return data[(y * columns + x) * 3 + k];
    }), 0.6)) as Rgb;
    const height = (y: number) => bend(seen[0] + y * ROW);
    return { box: { top: height(a), bottom: height(b + 1), left: side(left), right: side(right), score: 0, paper }, cut: { top: a < 3, bottom: b > count - 4 } };
  });
}

/** Where there is print of any kind, such as white letters right on the glass: no more than what has strokes, and nothing without them. */
export function findPrint(strip: Strip, seen: [number, number], bend: Bend, radius?: (v: number) => number): LabelBox | undefined {
  const { data, count, columns } = rowsOf(strip, seen, bend, ROW, 1, radius), at = (y: number, i: number) => { const p = (y * columns + i) * 3; return luma(data[p], data[p + 1], data[p + 2]); };
  const edge = (i: number) => i > 4 && i < columns - 7;
  const strokes = (read: (i: number) => number, from: number, to: number, contrast = 16) => {
    const places: number[] = [];
    for (let i = from, last = 0; i < to; i++) { const change = read(i + 2) - read(i); if (Math.abs(change) > contrast && Math.sign(change) !== last) { places.push(i); last = Math.sign(change); } }
    return places;
  };
  const found = Array.from({ length: count }, (_, y) => strokes((i) => at(y, i), 5, columns - 7).filter(edge));
  const rows = found.flatMap((places, y) => places.length > 5 ? [y] : []);
  // The longest stretch without a long pause.
  let best: number[] = [], run: number[] = [];
  for (const y of rows) { if (run.length && y - run.at(-1)! > 14) run = []; run.push(y); if (run.length > best.length) best = run; }
  if (best.length < (radius ? 6 : 12) || best.length < (best.at(-1)! - best[0]) * 0.25) return;
  // From further away, a rough glaze and the reflections along the sides can look like faint writing.
  if (radius && best.filter(y => strokes(i => at(y, i), 14, columns - 16, 40).length >= 8).length < 4) return;
  const places = best.flatMap((y) => found[y]), left = clamp(quantile(places, 0.004) - 4, 0, columns - 1), right = clamp(quantile(places, 0.996) + 6, 0, columns - 1);
  if (right - left < columns * 0.25) return;
  const height = (y: number) => bend(seen[0] + clamp(y, 0, count) * ROW), side = (i: number) => ({ u: columnAt(Math.round(i)), lean: 0, open: i < 2 || i > columns - 3 });
  return { top: height(best[0] - 3), bottom: height(best.at(-1)! + 4), left: side(left), right: side(right), score: 0, paper: [0, 0, 0] };
}

/** What is left of the glass at the borders: lines mostly much darker than the paper right inside. Letters near the edge stay. */
export function glassAround({ data, width, height }: Pixels) {
  const typical = (count: number, at: (i: number) => number) => quantile(Array.from({ length: Math.ceil(count / 3) }, (_, i) => { const p = at(i * 3) * 4; return Math.min(data[p], data[p + 1], data[p + 2]); }), 0.7);
  const border = (size: number, count: number, at: (depth: number, along: number) => number) => {
    const most = Math.round(size * 0.12), step = Math.max(3, Math.round(size * 0.015)), lights = Array.from({ length: most * 2 }, (_, depth) => typical(count, (i) => at(depth, i)));
    const paper = quantile(lights.slice(most), 0.5);
    let cut = 0;
    // A step, and not the slow way into the shade that the paper itself has towards the sides.
    // The outermost one: further in, it would be something printed.
    for (let depth = 0; depth < most && (!cut || depth < cut + step); depth++) if (lights[depth] < paper * 0.6 && lights[depth + step] > lights[depth] * 1.4 + 6) cut = depth + 1;
    // The line in between is half of each.
    return cut && cut + 2;
  };
  return {
    left: border(width, height, (depth, i) => i * width + depth), right: border(width, height, (depth, i) => i * width + width - 1 - depth),
    top: border(height, width, (depth, i) => depth * width + i), bottom: border(height, width, (depth, i) => (height - 1 - depth) * width + i),
  };
}
