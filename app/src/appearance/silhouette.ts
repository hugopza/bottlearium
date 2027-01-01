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
  /** How far apart both sides are there, as a share of the width: a hand is hardly ever the same on both. */
  uneven: Float32Array;
  /** How far the mask rounds off a corner, in body radii. */
  corner: number;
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
type Row = { t: number; left: number; right: number; /** How unlike both sides of the mask are, as a share of the width. */ uneven?: number };

/** Turns the axis onto the line through the middle of the rows, and measures them again from there. */
function centre({ x, y, dx, dy }: Axis, rows: Row[]): [Axis, Row[]] {
  const wide = quantile(rows.map(({ left, right }) => left + right), 0.7);
  const [a, b] = robustLine(rows.map(({ t }) => t), rows.map(({ left, right }) => (right - left) / 2), Math.max(1, wide * 0.02));
  const nx = dx + dy * b, ny = dy - dx * b, n = Math.hypot(nx, ny);
  return [{ x: x + dy * a, y: y - dx * a, dx: nx / n, dy: ny / n },
    rows.map(({ t, left, right, uneven }) => ({ t, left: left + a + b * t, right: right - a - b * t, uneven }))];
}

/** Axis, perspective and widths from the two sides of the bottle, in pixels of the photo. */
function measure(axis: Axis, rows: Row[], photo: { width: number; height: number }, pixel: number, ball = false): Silhouette | undefined {
  const length = rows.length, step = rows[1].t - rows[0].t;
  // A hand only ever adds width, and rarely the same on both sides.
  const half = rows.map(({ left, right }) => Math.min(left, right));
  const wide = quantile(half.slice(length * 0.35 | 0), 0.6);
  const body = rows.map(({ t }, i) => ({ t, h: half[i], i }))
    .filter(({ h, i }) => h > wide * 0.88 && h < wide * 1.15 && i > length * 0.2 && i < length * 0.97);
  const margin = 0.005 * photo.height;
  const inside = (t: number) => {
    const x = axis.x + axis.dx * t, y = axis.y + axis.dy * t;
    return x > margin && y > margin && x < photo.width - margin && y < photo.height - margin;
  };
  const seen = { top: inside(rows[0].t), base: inside(rows[length - 1].t) };
  // A round body has no straight part: whole and alike on both sides, its width says it all, and nothing tells the perspective.
  const round = ball || body.length < length * 0.25;
  if (round && !(seen.top && seen.base && quantile(rows.map(({ left, right }) => Math.abs(left - right) / (left + right)), 0.9) < 0.06)) return;
  const [a, b] = round ? [quantile(half, 0.97), 0] : robustLine(body.map(({ t }) => t), body.map(({ h }) => h), wide * 0.012);
  // The slope of the short straight part, drawn out over the whole bottle, tends to say too much: bottles of one mould agree best at 0.7.
  // Nobody holds the phone that near to a whole bottle: with more, it is the bottle that narrows.
  const most = Math.min(0.35 / (length * step), seen.top && seen.base ? 0.035 / a : Infinity), taper = clamp(0.7 * b / a, -most, most);
  const frame: Frame = { ...axis, radius: a, taper, top: 0, base: 0 };
  frame.top = toAxis(frame, rows[0].t);
  frame.base = toAxis(frame, rows[length - 1].t + step);
  if (!(frame.base - frame.top > 1.5) || !(a > 4)) return;

  const count = Math.floor((frame.base - frame.top) / STEP) + 1, widths = new Float32Array(count), uneven = new Float32Array(count);
  for (let i = 0, row = 0; i < count; i++) {
    const v = frame.top + i * STEP, t = frame.radius * v / (1 - frame.taper * frame.radius * v);
    while (row < length - 1 && rows[row + 1].t <= t) row++;
    widths[i] = half[row] / (frame.radius * (1 + frame.taper * t));
    uneven[i] = Math.max(rows[row].uneven ?? 0, Math.abs(rows[row].left - rows[row].right) / 2 / half[row]);
  }
  let start = 0, end = count - 1;
  const full = round ? 0.9 : 0.94, run = round ? 10 : 25;
  while (start < count && !widths.subarray(start, start + run).every((width) => width > full)) start++;
  while (end > start && widths[end] <= full) end--;
  if (end - start < (round ? 15 : 40)) return round ? undefined : measure(axis, rows, photo, pixel, true);
  return {
    frame, widths, uneven, corner: 5 * pixel / a, step: STEP, seen,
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
function snap(photo: Pixels, { x, y, dx, dy }: Axis, rows: Row[], pixel: number): Row[] {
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
  return Array.from({ length: count }, (_, i) => {
    const mask = guide(i);
    return { t: first + i * step, left: left[i], right: right[i], uneven: Math.max(0, Math.abs(mask.left - mask.right) - 1.5 * pixel) / (mask.left + mask.right) };
  });
}

export function findSilhouette(photo: Pixels, mask: Mask): Silhouette | undefined {
  const pixel = photo.width / mask.width, rough = trace(mask, pixel);
  if (!rough) return;
  const silhouette = measure(...centre(rough[0], snap(photo, ...rough, pixel)), photo, pixel);
  if (silhouette) squareTop(photo, silhouette);
  return silhouette;
}

/** The mask turns every flat top into a dome. Where the background is plain, the photo itself tells how wide it is there. */
function squareTop(photo: Pixels, { frame, widths, step, corner }: Silhouette) {
  const rows = Math.round(clamp(corner * 1.5, 0.2, 0.5) / step), usual = quantile(widths.subarray(rows, rows * 2), 0.5), far = usual + 0.3;
  const color = [0, 0, 0], at = (u: number, v: number) => { sample(photo, ...toPhoto(frame, u, v), color); return [...color]; };
  for (let i = 1; i < rows; i++) {
    const v = frame.top + i * step;
    const [left, right] = [-1, 1].map((sign) => {
      const wall = at(sign * far, v);
      for (let u = far, run = 0; u > widths[i]; u -= 0.01) {
        if (Math.hypot(...at(sign * u, v).map((value, k) => value - wall[k])) < 28) run = 0;
        else if (++run === 3) return u + 0.02;
      }
      return 0;
    });
    if (Math.abs(left - right) < 0.06 && Math.max(left, right) < far - 0.05) widths[i] = Math.max(widths[i], (left + right) / 2);
  }
}

/** A blur along the list, `wide` samples to each side. */
function blur(values: number[], wide: number) {
  const reach = Math.ceil(wide * 2.5), weights = Array.from({ length: 2 * reach + 1 }, (_, j) => Math.exp(-((j - reach) ** 2) / (2 * wide * wide)));
  return values.map((_, i) => {
    let sum = 0, weight = 0;
    for (let j = 0; j <= 2 * reach; j++) {
      const at = i + j - reach;
      if (at >= 0 && at < values.length) { sum += weights[j] * values[at]; weight += weights[j]; }
    }
    return sum / weight;
  });
}

/** Steady values between the rows that can be believed, which are bridged with straight lines. */
function bridge(values: number[], good: boolean[]) {
  const out = [...values];
  for (let i = 0, last = -1; i <= values.length; i++) {
    if (i < values.length && !good[i]) continue;
    for (let j = last + 1; j < i; j++) {
      const a = out[last], b = values[i];
      out[j] = last < 0 ? b : i === values.length ? a : a + (b - a) * (j - last) / (i - last);
    }
    last = i;
  }
  return out;
}

/** Few, smooth points from the base to the top: [height, radius] as fractions of the bottle's height. */
export function outline({ widths, uneven, corner, step, seen }: Silhouette, hang = 0): [number, number][] | undefined {
  const count = widths.length - Math.round(hang / step), height = count * step;
  // A base that barely touches the edge of the photo hides nothing.
  if (!seen.top || (!seen.base && height < 8.5) || height < 1.9 || height > 13) return;
  const steady: number[] = [];
  for (let i = 0; i < count; i++) {
    const near: number[] = [];
    for (let j = -2; j <= 2; j++) near.push(widths[clamp(i + j, 2, count - 1)]);
    steady.push(quantile(near, 0.5));
  }
  const shoulder = steady.findIndex((value, i) => value > 0.965 && steady.slice(i, i + 10).every((next) => next > 0.94));
  if (shoulder < 0 || shoulder > count * 0.75) return;
  // Seen a little from above, and by the mask, every flat top is a dome. Only a stopper much wider than what is under it may really be round.
  const first = Math.round(0.4 / step), cap = Math.max(...steady.slice(0, first + 1)), deep = Math.round(cap / step);
  const round = steady[Math.round(0.33 * deep)] < 0.8 * cap && cap > 1.15 * Math.min(...steady.slice(first, 4 * deep));
  const from = Math.round(Math.max(0.55 * cap, 0.16) / step), flat = !round;
  if (flat) { const near = steady.slice(from, from + 7), most = near.indexOf(Math.max(...near)); steady.fill(near[most], 0, from + most); }
  // Where a hand or a shadow covers one side, and a little around it, the outline goes on from what is seen.
  const even = Array.from({ length: count }, (_, i) => uneven[i] < 0.035 || (i < from && flat));
  const good = even.map((_, i) => even.slice(Math.max(0, i - 3), i + 4).every(Boolean));

  // The mask also rounds off the base, so only what sticks out is believed down there.
  const last = count - Math.round(0.14 / step), low = count - Math.round(clamp(corner, 0.16, 0.4) / step);
  const known = good.slice(shoulder, last), body = bridge(steady.slice(shoulder, last).map((value, i) => i + shoulder < low ? value : Math.max(value, steady[low])), known);
  // A straight mould is drawn straight: what is left of the perspective and of the noise is not its shape. Glass bends slowly, and fingers do not.
  const rows = body.map((_, i) => i).filter((i) => known[i]), calm = blur(body, 4);
  const [a, b] = rows.length > 20 ? robustLine(rows, rows.map((i) => calm[i]), 0.01) : [1, 0];
  const bent = Math.max(0, ...calm.map((value, i) => Math.abs(value - a - b * i)));
  const steep = Math.max(0, ...calm.slice(0, -Math.round(0.6 / step)).map((value, i) => i < 10 ? 0 : Math.abs(value - calm[i - 10]) / 10 / step));
  const share = rows.length / known.length, shaped = bent > 0.055 && (share > 0.98 ? steep < 0.8 : share > 0.9 && height < 5.5 ? steep < 0.3 : share > 0.7 && steep < 0.2);
  if (!shaped && body.filter((value) => Math.abs(value - 1) < 0.05).length < body.length * 0.6) return;

  let level = shoulder;
  if (!shaped) {
    // The shoulder still rounds off a little before the body is straight.
    while (level < shoulder + 40 && steady[level] < 0.992) level++;
    steady.fill(1, level);
  }
  const neck = quantile(steady.slice(count * 0.05 | 0, count * 0.2 | 0), 0.4);
  if (neck < 0.15 || neck > 0.75) return;
  const line = [...steady.slice(0, shoulder), ...(shaped ? body : steady.slice(shoulder, last)), ...Array(count - last).fill(shaped ? body[body.length - 1] : 1)];
  // Above the body, what cannot be believed at least never widens on the way up, except for the ring at the mouth.
  // With a hand about, that goes for all of it.
  const ring = Math.round(count * 0.14), held = good.slice(ring, last).filter(Boolean).length < 0.85 * (last - ring);
  for (let i = shoulder - 1; i >= 0; i--) if (!good[i] || (held && i >= ring)) line[i] = Math.min(line[i], i < ring ? 1.25 * neck : line[i + 1]);
  const fine = blur(line, 1.3), wide = blur(line, 5);
  // Edges of a cap stay; the long lines of the body lose the noise.
  const smooth = fine.map((value, i) => !shaped && i >= level ? 1 : i < shoulder ? value : wide[i]);
  // The base bends inwards at the very end: every drawing rounds it off by itself.
  const foot = shaped ? last : level;
  const points: [number, number][] = [];
  const add = (i: number, r = smooth[i]) => { points.push([+((count - i) / count).toFixed(4), +(r / count / step).toFixed(4)]); };
  /** The `most` points that matter most, in order. */
  const simplify = (most: number) => {
    const kept = [0, foot];
    while (kept.length < most) {
      let gap = 0.005, far = -1, after = 0;
      for (let k = 1; k < kept.length; k++) for (let i = kept[k - 1] + 1; i < kept[k]; i++) {
        const p = kept[k - 1], q = kept[k], d = Math.abs(smooth[i] - smooth[p] - (smooth[q] - smooth[p]) * (i - p) / (q - p));
        if (d > gap) { gap = d; far = i; after = k; }
      }
      if (far < 0) break;
      kept.splice(after, 0, far);
    }
    return kept;
  };
  for (const i of simplify(60)) add(i);
  const end = smooth[foot];
  points.push([+(0.12 / height).toFixed(4), +(end / height).toFixed(4)], [0, +(0.93 * end / height).toFixed(4)]);
  return points.reverse();
}
