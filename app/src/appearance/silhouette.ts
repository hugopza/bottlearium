// From a rough mask of the bottle to its axis, its perspective and a clean symmetric outline.
import { clamp, quantile, robustLine, sample } from './image.ts';
import type { Pixels } from './image.ts';

/** Confidence (0 to 1) that each pixel is bottle; the mask may be smaller than the photo. */
export type Mask = { data: Float32Array; width: number; height: number };

/**
 * Bottle coordinates over the photo. `v` runs down the axis and `u` across it, both in body radii; on the photo,
 * the bottle widens by `taper` per pixel along the axis.
 */
export type Frame = {
  x: number; y: number; dx: number; dy: number; radius: number; taper: number;
  /** Where the bottle starts and ends, in `v`. */
  top: number; base: number;
};

export type Silhouette = {
  frame: Frame;
  /** Half width at `top + i * step`, in body radii. */
  widths: Float32Array; step: number;
  /** Which ends are inside the photo. */
  seen: { top: boolean; base: boolean };
  /** The straight part, in `v`. */
  body: [number, number];
};

const STEP = 0.02;

/** Photo position of a point of the bottle. */
export function toPhoto({ x, y, dx, dy, radius, taper }: Frame, u: number, v: number): [number, number] {
  const t = radius * v / (1 - taper * radius * v), s = radius * u * (1 + taper * t);
  return [x + dx * t + dy * s, y + dy * t - dx * s];
}

function toAxis(frame: Frame, t: number) {
  return t / (frame.radius * (1 + frame.taper * t));
}

/** Height on the bottle, in `v`, of a point of the photo. */
export const toBottle = (frame: Frame, x: number, y: number) => toAxis(frame, (x - frame.x) * frame.dx + (y - frame.y) * frame.dy);

/** Keeps only the main piece, favouring the middle of the photo. */
function mainPiece({ data, width }: Mask) {
  const label = new Int32Array(data.length), stack: number[] = [];
  let best = 0, bestScore = 0, next = 0;
  for (let start = 0; start < label.length; start++) {
    if (label[start] || data[start] < 0.5) continue;
    let score = 0;
    label[start] = ++next;
    stack.push(start);
    while (stack.length) {
      const p = stack.pop()!, x = p % width;
      score += Math.abs(x / width - 0.5) < 0.2 ? 1 : 0.2;
      for (const n of [p - width, p + width, x ? p - 1 : -1, x < width - 1 ? p + 1 : -1]) {
        if (n >= 0 && n < label.length && !label[n] && data[n] >= 0.5) { label[n] = next; stack.push(n); }
      }
    }
    if (score > bestScore) { bestScore = score; best = next; }
  }
  const piece = data.map((value, i) => label[i] === best || value < 0.5 ? value : 0);
  // A shine on the glass or the capsule may leave a hole in it.
  const seen = new Uint8Array(piece.length), mass = label.reduce((sum, value) => sum + Number(value === best), 0);
  for (let start = 0; start < piece.length; start++) {
    if (seen[start] || piece[start] >= 0.5) continue;
    const hole = [start];
    let open = false;
    seen[start] = 1;
    for (let i = 0; i < hole.length; i++) {
      const p = hole[i], x = p % width;
      if (!x || x === width - 1 || p < width || p >= piece.length - width) { open = true; continue; }
      for (const n of [p - width, p + width, p - 1, p + 1]) if (!seen[n] && piece[n] < 0.5) { seen[n] = 1; hole.push(n); }
    }
    if (!open && hole.length < mass * 0.04) for (const p of hole) piece[p] = 1;
  }
  return piece;
}

type Axis = { x: number; y: number; dx: number; dy: number };
/** Distance from the axis to each side, `t` pixels along it. */
type Row = { t: number; left: number; right: number };

/** Turns the axis onto the line through the middle of the rows, and measures them again from there. */
function centre({ x, y, dx, dy }: Axis, rows: Row[]): [Axis, Row[]] {
  const wide = quantile(rows.map(({ left, right }) => left + right), 0.7);
  const [a, b] = robustLine(rows.map(({ t }) => t), rows.map(({ left, right }) => (right - left) / 2), Math.max(1, wide * 0.02));
  const nx = dx + dy * b, ny = dy - dx * b, n = Math.hypot(nx, ny);
  return [{ x: x + dy * a, y: y - dx * a, dx: nx / n, dy: ny / n },
    rows.map(({ t, left, right }) => ({ t, left: left + a + b * t, right: right - a - b * t }))];
}

/** Axis, perspective and widths from the two sides of the bottle, in pixels of the photo. */
function measure(axis: Axis, rows: Row[], photo: { width: number; height: number }): Silhouette | undefined {
  const length = rows.length, step = rows[1].t - rows[0].t;
  // A hand only ever adds width, and rarely the same on both sides.
  const half = rows.map(({ left, right }) => Math.min(left, right));
  const wide = quantile(half.slice(length * 0.35 | 0), 0.6);
  const body = rows.map(({ t }, i) => ({ t, h: half[i], i }))
    .filter(({ h, i }) => h > wide * 0.88 && h < wide * 1.15 && i > length * 0.2 && i < length * 0.97);
  if (body.length < length * 0.2) return;
  const [a, b] = robustLine(body.map(({ t }) => t), body.map(({ h }) => h), wide * 0.012);
  // The slope of the short straight part, drawn out over the whole bottle, tends to say too much: bottles of one mould agree best at 0.7.
  const most = 0.35 / (length * step), taper = clamp(0.7 * b / a, -most, most);
  const frame: Frame = { ...axis, radius: a, taper, top: 0, base: 0 };
  frame.top = toAxis(frame, rows[0].t);
  frame.base = toAxis(frame, rows[length - 1].t + step);
  if (!(frame.base - frame.top > 1.5) || !(a > 4)) return;

  const count = Math.floor((frame.base - frame.top) / STEP) + 1, widths = new Float32Array(count);
  for (let i = 0, row = 0; i < count; i++) {
    const v = frame.top + i * STEP, t = frame.radius * v / (1 - frame.taper * frame.radius * v);
    while (row < length - 1 && rows[row + 1].t <= t) row++;
    widths[i] = half[row] / (frame.radius * (1 + frame.taper * t));
  }
  let start = 0, end = count - 1;
  while (start < count && !widths.subarray(start, start + 25).every((width) => width > 0.94)) start++;
  while (end > start && widths[end] <= 0.94) end--;
  if (end - start < 40) return;
  const margin = 0.005 * photo.height;
  const inside = (t: number) => {
    const x = axis.x + axis.dx * t, y = axis.y + axis.dy * t;
    return x > margin && y > margin && x < photo.width - margin && y < photo.height - margin;
  };
  return {
    frame, widths, step: STEP, seen: { top: inside(rows[0].t), base: inside(rows[length - 1].t) },
    body: [frame.top + start * STEP, frame.top + end * STEP],
  };
}

/** The outline as rough as the mask is. */
function trace(source: Mask, k: number): [Axis, Row[]] | undefined {
  const { width, height } = source, data = mainPiece(source);
  const at = (x: number, y: number) => {
    if (x < 0 || y < 0 || x > width - 1 || y > height - 1) return 0;
    const x0 = Math.min(width - 2, x | 0), y0 = Math.min(height - 2, y | 0), fx = x - x0, fy = y - y0, p = y0 * width + x0;
    return (data[p] * (1 - fx) + data[p + 1] * fx) * (1 - fy) + (data[p + width] * (1 - fx) + data[p + width + 1] * fx) * fy;
  };
  let mass = 0, x = 0, y = 0;
  for (let p = 0; p < data.length; p++) if (data[p] >= 0.5) { mass++; x += p % width; y += p / width | 0; }
  if (mass < width * height * 0.02) return;
  let axis: Axis = { x: x / mass, y: y / mass, dx: 0, dy: 1 }, rows: Row[] = [];
  const reach = Math.hypot(width, height);
  for (let round = 0; round < 5; round++) {
    rows = [];
    const { x, y, dx, dy } = axis;
    for (let t = -reach; t < reach; t += 1) {
      const px = x + dx * t, py = y + dy * t;
      if (at(px, py) < 0.5) continue;
      const side = (sign: number) => {
        for (let s = 0.5, last = 1; ; s += 0.5) {
          const value = at(px + dy * sign * s, py - dx * sign * s);
          if (value < 0.5) return s - 0.5 + 0.5 * (last - 0.5) / Math.max(1e-6, last - value);
          last = value;
        }
      };
      rows.push({ t, left: side(-1), right: side(1) });
    }
    if (rows.length < 40) return;
    if (round < 4) [axis] = centre(axis, rows);
  }
  // The longest run along the axis is the bottle.
  let from = 0, bestFrom = 0, bestTo = 0;
  for (let i = 1; i <= rows.length; i++) {
    if (i < rows.length && rows[i].t - rows[i - 1].t < 4) continue;
    if (i - from > bestTo - bestFrom) { bestFrom = from; bestTo = i; }
    from = i;
  }
  rows = rows.slice(bestFrom, bestTo);
  if (rows.length < 40) return;
  return [{ ...axis, x: (axis.x + 0.5) * k - 0.5, y: (axis.y + 0.5) * k - 0.5 },
    rows.map(({ t, left, right }) => ({ t: t * k, left: left * k, right: right * k }))];
}

/** Moves each side onto the nearby line where the photo changes most, as one smooth path. */
function snap(photo: Pixels, { x, y, dx, dy }: Axis, rows: Row[]): Row[] {
  const wide = quantile(rows.map(({ left, right }) => Math.min(left, right)), 0.7), pitch = Math.max(1, wide / 90);
  const reach = 9, options = 2 * reach + 1, step = Math.max(pitch * 1.5, 1), color = [0, 0, 0];
  const first = rows[0].t, count = Math.floor((rows[rows.length - 1].t - first) / step) + 1;
  const guide = (i: number) => rows[Math.min(rows.length - 1, Math.round(i * step / (rows[1].t - first)))];
  const path = (sign: 1 | -1) => {
    const start = Array.from({ length: count }, (_, i) => {
      const { left, right } = guide(i);
      // Where one side has a hand, the other one knows better.
      return Math.min(sign > 0 ? right : left, Math.min(left, right) * 1.04);
    });
    const gain = new Float32Array(count * options), line = new Float32Array((options + 4) * 3);
    for (let i = 0; i < count; i++) {
      line.fill(0);
      for (let o = 0; o < options + 4; o++) for (const along of [-1, 0, 1]) {
        const s = sign * (start[i] + (o - reach - 2) * pitch), t = first + (i + along * 0.6) * step;
        sample(photo, x + dx * t + dy * s, y + dy * t - dx * s, color);
        for (let k = 0; k < 3; k++) line[o * 3 + k] += color[k] / 3;
      }
      // Any clear edge counts the same: that of the label is often stronger than that of the bottle.
      for (let o = 0; o < options; o++) {
        let change = 0;
        for (let k = 0; k < 3; k++) change += (line[(o + 1) * 3 + k] - line[(o + 3) * 3 + k]) ** 2;
        change = Math.sqrt(change);
        gain[i * options + o] = change / (change + 12) - 0.9 * ((o - reach) / reach) ** 2 + 0.15 * (o - reach) / reach;
      }
    }
    const from = new Int8Array(count * options);
    for (let i = 1; i < count; i++) for (let o = 0; o < options; o++) {
      let best = -Infinity;
      for (let d = -2; d <= 2; d++) {
        const p = o + d;
        if (p < 0 || p >= options) continue;
        const score = gain[(i - 1) * options + p] - 0.18 * Math.abs(d);
        if (score > best) { best = score; from[i * options + o] = p; }
      }
      gain[i * options + o] += best;
    }
    const sides = new Float64Array(count);
    let o = 0;
    for (let p = 1; p < options; p++) if (gain[(count - 1) * options + p] > gain[(count - 1) * options + o]) o = p;
    for (let i = count - 1; i >= 0; i--) { sides[i] = start[i] + (o - reach) * pitch; o = from[i * options + o]; }
    return sides;
  };
  const left = path(-1), right = path(1);
  return Array.from({ length: count }, (_, i) => ({ t: first + i * step, left: left[i], right: right[i] }));
}

export function findSilhouette(photo: Pixels, mask: Mask): Silhouette | undefined {
  const rough = trace(mask, photo.width / mask.width);
  if (!rough) return;
  return measure(...centre(rough[0], snap(photo, ...rough)), photo);
}

/** Few, smooth points from the base to the top: [height, radius] as fractions of the bottle's height. */
export function outline({ widths, step, seen }: Silhouette, hang = 0): [number, number][] | undefined {
  const count = widths.length - Math.round(hang / step), height = count * step;
  // A base that barely touches the edge of the photo hides nothing.
  if (!seen.top || (!seen.base && height < 8.5) || height < 4 || height > 13) return;
  const steady: number[] = [];
  for (let i = 0; i < count; i++) {
    const near: number[] = [];
    for (let j = -4; j <= 4; j++) near.push(widths[clamp(i + j, 2, count - 1)]);
    steady.push(quantile(near, 0.5));
  }
  // The body is straight: from the shoulder down, nothing but the base may leave the line.
  const shoulder = steady.findIndex((value, i) => value > 0.965 && steady.slice(i, i + 20).every((next) => next > 0.94));
  if (shoulder < 0 || shoulder > count * 0.75) return;
  const straight = steady.slice(shoulder, count - 10);
  if (straight.filter((value) => Math.abs(value - 1) < 0.05).length < straight.length * 0.6) return;
  // The shoulder still rounds off a little before the body is straight.
  let level = shoulder;
  while (level < shoulder + 40 && steady[level] < 0.992) level++;
  for (let i = level; i < count; i++) steady[i] = 1;
  // Above it, a bottle never widens on the way up, except for the ring at the mouth.
  const ring = Math.round(count * 0.12);
  for (let i = level - 1; i >= ring; i--) steady[i] = Math.min(steady[i], steady[i + 1]);
  const neck = quantile(steady.slice(count * 0.05 | 0, count * 0.2 | 0), 0.4);
  if (neck < 0.2 || neck > 0.75) return;
  for (let i = 0; i < ring; i++) steady[i] = Math.min(steady[i], neck * 1.2);
  const smooth = steady.map((value, i) => {
    if (i >= level) return value;
    let sum = 0, weight = 0;
    for (let j = -5; j <= 5; j++) {
      const w = Math.exp(-j * j / 10);
      sum += w * steady[clamp(i + j, 0, count - 1)]; weight += w;
    }
    return sum / weight;
  });
  const points: [number, number][] = [];
  const add = (i: number) => { points.push([+((count - i) / count).toFixed(4), +(smooth[i] / count / step).toFixed(4)]); };
  const split = (a: number, b: number) => {
    let far = -1, gap = 0.006;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs(smooth[i] - smooth[a] - (smooth[b] - smooth[a]) * (i - a) / (b - a));
      if (d > gap) { gap = d; far = i; }
    }
    if (far >= 0) { split(a, far); add(far); split(far, b); }
  };
  add(0); split(0, level); add(level);
  const body = +(1 / height).toFixed(4);
  points.push([+(body * 0.12).toFixed(4), body], [0, +(body * 0.93).toFixed(4)]);
  return points.reverse();
}
