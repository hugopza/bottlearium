// Finds the edges of the main label on the straight part of the bottle and unrolls it.
import { clamp, luma, quantile, sample } from './image.ts';
import type { Pixels, Rgb } from './image.ts';
import { toPhoto } from './silhouette.ts';
import type { Silhouette } from './silhouette.ts';

/** The bottle standing straight: `scale` pixels per body radius, its axis in the middle column. */
export type Strip = { data: Float32Array; width: number; height: number; scale: number; top: number };
/** An edge across the bottle: height at the axis, how far its middle hangs below its ends, and slope. */
export type Curve = { v: number; sag: number; slope: number; /** What the paper really does, on top of that curve, from side to side. */ bend?: number[] };
/** A side of the label: `u` at mid height, and how much it leans from top to bottom. */
export type Edge = { u: number; lean: number; open: boolean };
export type LabelBox = { top: Curve; bottom: Curve; left: Edge; right: Edge; score: number; paper: Rgb };

const HALF = 1.1;
const REACH = 0.985; // Beyond this the surface turns away from the camera.

export function straighten(photo: Pixels, { frame }: Silhouette, scale = 110): Strip {
  const width = Math.round(2 * HALF * scale) + 1, height = Math.ceil((frame.base - frame.top) * scale);
  const data = new Float32Array(width * height * 3);
  const step = frame.radius / scale, taps = Math.max(1, Math.min(4, Math.round(step))), color = [0, 0, 0];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const p = (y * width + x) * 3;
    for (let j = 0; j < taps; j++) for (let i = 0; i < taps; i++) {
      const [px, py] = toPhoto(frame, (x + (i + 0.5) / taps - 0.5) / scale - HALF, frame.top + (y + (j + 0.5) / taps - 0.5) / scale);
      sample(photo, px, py, color);
      for (let k = 0; k < 3; k++) data[p + k] += color[k] / taps / taps;
    }
  }
  return { data, width, height, scale, top: frame.top };
}

export function heightAt({ v, sag, slope, bend }: Curve, u: number) {
  const line = v - sag * (1 - Math.sqrt(Math.max(0, 1 - u * u))) + slope * u;
  if (!bend) return line;
  const at = clamp((u + 1) / 2 * (bend.length - 1), 0, bend.length - 1.001), i = at | 0;
  return line + bend[i] * (1 - at + i) + bend[i + 1] * (at - i);
}

function read({ data, width, height, scale, top }: Strip, u: number, v: number, k: number) {
  const x = clamp(Math.round((u + HALF) * scale), 0, width - 1), y = clamp(Math.round((v - top) * scale), 0, height - 1);
  return data[(y * width + x) * 3 + k];
}

/**
 * How firmly the colour changes all along a line: the weak end of the differences, in the direction of their mean.
 * Letters and drawings change it only here and there.
 */
function firmness(strip: Strip, count: number, point: (i: number) => [number, number], du: number, dv: number) {
  const inner: Rgb = [0, 0, 0], outer: Rgb = [0, 0, 0], diff = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const [u, v] = point(i);
    for (let k = 0; k < 3; k++) {
      const a = (read(strip, u + du, v + dv, k) + read(strip, u + 1.7 * du, v + 1.7 * dv, k)) / 2;
      const b = (read(strip, u - du, v - dv, k) + read(strip, u - 1.7 * du, v - 1.7 * dv, k)) / 2;
      inner[k] += a / count; outer[k] += b / count;
      diff[i * 3 + k] = a - b;
    }
  }
  const mean = inner.map((value, k) => value - outer[k]), size = Math.hypot(...mean);
  if (size < 6) return { edge: 0, inner, outer };
  const steps = new Float32Array(count);
  for (let i = 0; i < count; i++) steps[i] = (diff[i * 3] * mean[0] + diff[i * 3 + 1] * mean[1] + diff[i * 3 + 2] * mean[2]) / size;
  steps.sort();
  return { edge: steps[Math.round(0.2 * (count - 1))], inner, outer };
}

/** Difference between two colours of paper; a shadow counts for less than another colour. */
function distance(a: Rgb, b: Rgb) {
  const light = luma(...a) - luma(...b);
  return Math.hypot(a[0] - b[0] - light, a[1] - b[1] - light, a[2] - b[2] - light, light * 0.5);
}

const tint = (a: Rgb, b: Rgb) => Math.hypot(...a.map((value, k) => value / (luma(...a) + 10) - b[k] / (luma(...b) + 10)));

type Level = Curve & { edge: number; /** Colours below and above the edge. */ inner: Rgb; outer: Rgb };

/** The best edges across the bottle. */
function levels(strip: Strip, [from, to]: [number, number], reach = 0.6, near?: Curve, [least, most] = [-4, 4]) {
  const found: Level[] = [], px = 1 / strip.scale, count = 21;
  const sags = near ? Array.from({ length: most - least + 1 }, (_, i) => near.sag + (least + i) * 0.012) : [-0.2, -0.13, -0.07, 0, 0.07, 0.13, 0.2, 0.27, 0.34, 0.42];
  const slopes = near ? [-3, -2, -1, 0, 1, 2, 3].map((i) => near.slope + i * 0.006) : [-0.08, -0.05, -0.025, 0, 0.025, 0.05, 0.08];
  for (let v = from; v <= to; v += near ? px : 2 * px) {
    let best: Level | undefined;
    for (const sag of sags) for (const slope of slopes) {
      const curve = { v, sag, slope };
      const { edge, inner, outer } = firmness(strip, count, (i) => {
        const u = (i / (count - 1) * 2 - 1) * reach;
        return [u, heightAt(curve, u)];
      }, 0, 3 * px);
      if (!best || edge > best.edge) best = { ...curve, edge, inner, outer };
    }
    if (best && best.edge > 6) found.push(best);
  }
  found.sort((a, b) => b.edge - a.edge);
  const kept: Level[] = [];
  for (const level of found) if (kept.length < 9 && kept.every(({ v }) => Math.abs(v - level.v) > 0.07)) kept.push(level);
  return kept;
}

type Side = Edge & { edge: number; inner: Rgb; outer: Rgb };

/** Typical colour along the bottle between two heights. */
function along(strip: Strip, top: Curve, bottom: Curve, u: number) {
  return [0, 1, 2].map((k) => quantile(Array.from({ length: 31 }, (_, i) => {
    const f = 0.05 + 0.9 * i / 30;
    return read(strip, u, heightAt(top, u) * (1 - f) + heightAt(bottom, u) * f, k);
  }), 0.5)) as Rgb;
}

/** Edges along the bottle between two heights. */
function sides(strip: Strip, top: Curve, bottom: Curve, side: 1 | -1) {
  const found: Side[] = [], px = 1 / strip.scale, count = 21;
  const tilt = -(top.slope + bottom.slope) / 2 * (bottom.v - top.v);
  for (let d = 0.35; d <= REACH; d += px) {
    let best: Side | undefined;
    for (const lean of [-0.06, -0.03, 0, 0.03, 0.06, tilt]) {
      const u = -side * d;
      if (d + Math.abs(lean) / 2 > 1) continue;
      const { edge, inner, outer } = firmness(strip, count, (i) => {
        const f = 0.05 + 0.9 * i / (count - 1), at = u + lean * (f - 0.5);
        return [at, heightAt(top, at) * (1 - f) + heightAt(bottom, at) * f];
      }, side * (d > 0.93 ? 1.6 : 2.4) * px, 0);
      if (edge > (best?.edge ?? 5)) best = { u, lean, open: false, edge, inner, outer };
    }
    if (best) found.push(best);
  }
  found.sort((a, b) => b.edge - a.edge);
  const kept: Side[] = [];
  for (const item of found) if (kept.length < 4 && kept.every(({ u }) => Math.abs(u - item.u) > 0.05)) kept.push(item);
  // A label that goes on behind the bottle has no edge to be seen there.
  const inner = along(strip, top, bottom, -side * 0.94);
  kept.push({ u: -side * REACH, lean: 0, open: true, edge: 0, inner, outer: inner });
  return kept;
}

export function findLabel(strip: Strip, { body, frame }: Silhouette, expected = false): LabelBox | undefined {
  const range: [number, number] = [Math.max(frame.top + 0.1, body[0] - 0.15), Math.max(Math.min(body[1] + 0.1, frame.base - 0.08), frame.base - 0.3)];
  if (range[1] - range[0] < 0.8 || frame.radius < 40) return;
  const tops = levels(strip, range), bottoms = tops.map((level) => ({ ...level, inner: level.outer, outer: level.inner }));
  // What is a strong edge depends on the light of the photo.
  const strongest = Math.max(0, ...tops.map(({ edge }) => edge)), worth = ({ edge, inner, outer }: { edge: number; inner: Rgb; outer: Rgb }) => {
    // The same edge weighs less in the shade.
    const contrast = edge * 200 / (Math.max(luma(...inner), luma(...outer)) + 30);
    return contrast / (contrast + 6 + 0.15 * strongest);
  };
  // A faint line across the paper is part of the drawing, not its end.
  const clear = (paper: Rgb) => Math.max(9, 0.12 * strongest, (expected ? 0.15 : 0.25) * luma(...paper));
  const boxes: (LabelBox & { across: number })[] = [], sure = expected ? 0.75 : 0.88;
  for (const top of tops) for (const bottom of bottoms) {
    const tall = bottom.v - top.v;
    if (tall < 0.8 || Math.abs(top.sag - bottom.sag) > 0.1 + 0.17 * tall || Math.abs(top.slope - bottom.slope) > 0.09) continue;
    const across = distance(top.inner, bottom.inner);
    if (across > 70 || Math.min(top.edge, bottom.edge) < clear(top.inner)) continue;
    for (const left of sides(strip, top, bottom, 1)) for (const right of sides(strip, top, bottom, -1)) {
      // A letter by the side: the paper goes on past it.
      if ([left, right].some(({ open, outer }) => !open && distance(outer, top.inner) < 20 && distance(outer, top.outer) > 40)) continue;
      // The same above or below as at the sides: these edges are of something printed in the middle of the paper.
      if ([left, right].some((side) => Math.min(distance(top.outer, side.inner), distance(bottom.outer, side.inner)) < 15)) continue;
      const open = Number(left.open) + Number(right.open);
      let score = worth(top) + worth(bottom) + (left.open ? 0.35 : worth(left)) + (right.open ? 0.35 : worth(right));
      // The margin of a label has one colour all around.
      const margins = [top.inner, bottom.inner, left.inner, right.inner], paper = [0, 1, 2].map((k) => quantile(margins.map((margin) => margin[k]), 0.5)) as Rgb;
      const apart = (colours: Rgb[]) => Math.max(...colours.map((a) => Math.max(...colours.map((b) => distance(a, b)))));
      // Where it goes on behind the bottle it may well be darker.
      const lit = margins.map((margin, i) => {
        if (i < 2 || !(i === 2 ? left : right).open) return margin;
        const light = clamp((luma(...top.inner) + 10) / (luma(...margin) + 10), 1, 1.5);
        return margin.map((value) => value * light) as Rgb;
      });
      const spread = Math.min(apart(margins), apart(lit) + 10);
      score -= spread / 110 + open * 0.05;
      // Paper that goes on behind the bottle keeps its tint, however dark it gets there.
      for (const side of [left, right]) if (side.open) score -= 0.6 * tint(side.inner, top.inner);
      // Past a real side there is glass, not more paper.
      for (const { edge, outer, inner } of [left, right]) {
        if (edge && Math.min(distance(outer, top.outer), distance(outer, bottom.outer)) > distance(outer, inner)) score -= 0.5;
      }
      score += 0.2 * Math.min(4.5, tall) + 0.45 * (right.u - left.u);
      if (score < (expected ? 2.5 : 2.9)) continue;
      boxes.push({ top, bottom, left, right, score, paper, across });
    }
  }
  // Paper of one colour from top to bottom goes first: else another band of the bottle may have come along.
  const rank = ({ score, across }: { score: number; across: number }) => score - across / 200;
  for (const box of boxes.sort((a, b) => rank(b) - rank(a)).slice(0, 4)) {
    // Settle the two long edges with the real width and finer steps.
    const reach = clamp(Math.min(-box.left.u, box.right.u) - 0.05, 0.4, 0.95);
    const settle = (curve: Curve, sag = curve.sag, range?: [number, number]): Level | undefined => levels(strip, [curve.v - 0.03, curve.v + 0.03], reach, { ...curve, sag }, range)[0];
    let top = settle(box.top), bottom = settle(box.bottom);
    // Seen from any height, level lines hang more the lower they are. When these do not, the bend of one was taken from the other side.
    if (top && bottom && bottom.sag < top.sag - 0.06) {
      const lower = settle(box.bottom, top.sag, [-4, 25]), upper = settle(box.top, bottom.sag, [-25, 4]);
      if (lower && (!upper || lower.edge + top.edge >= upper.edge + bottom.edge)) bottom = lower;
      else if (upper) top = upper;
    }
    if (!top || !bottom || Math.min(top.edge, bottom.edge) < clear(box.paper)) continue;
    if (!crosses(strip, top, box, sure) || !crosses(strip, bottom, box, sure)) continue;
    // Between two colours of paper, a firm line from side to side says that they are two things.
    if (box.across > 25 && tops.some((level) => level.v - top.v > 0.15 && bottom.v - level.v > 0.15 && level.edge > 1.2 * Math.min(top.edge, bottom.edge) && crosses(strip, level, box, sure))) return;
    // Above and below a label there is the same glass, and no label is nearly as tall as the bottle.
    const beyond = distance(top.outer, bottom.inner);
    if (beyond > 100 || (beyond > 60 && tint(top.outer, bottom.inner) > 0.55) || bottom.v - top.v > 5.6) return;
    if (goesOn(strip, box, top, -1) || goesOn(strip, box, bottom, 1)) return;
    return { ...box, top: follow(strip, top, box), bottom: follow(strip, bottom, box) };
  }
}

/** The edges of a label whose place is roughly known. Where nothing firm is near, they stay as they were. */
export function settleBox(strip: Strip, box: LabelBox, known: { top: boolean; bottom: boolean }): LabelBox {
  const reach = clamp(Math.min(-box.left.u, box.right.u) - 0.05, 0.3, 0.9);
  const edge = (curve: Curve, isKnown: boolean, side: 1 | -1) => {
    // From glass to lighter paper, and not the other way round: that would be the end of the label next to it.
    const level = isKnown ? levels(strip, [curve.v - 0.08, curve.v + 0.08], reach, curve, [-7, 7]).find(({ inner, outer }) => side * (luma(...inner) - luma(...outer)) > 0) : undefined;
    return level && level.edge > 9 ? follow(strip, level, box) : curve;
  };
  return { ...box, top: edge(box.top, known.top, 1), bottom: edge(box.bottom, known.bottom, -1) };
}

/** Whether the paper is still there past its end: then the edge was one of the drawing, and where the label ends is not known. */
export function goesOn(strip: Strip, { left, right, paper }: LabelBox, curve: Curve, side: 1 | -1) {
  const count = 31;
  let same = 0;
  for (let i = 0; i < count; i++) {
    const u = left.u + 0.1 + (right.u - left.u - 0.2) * i / (count - 1), v = heightAt(curve, u) + side * 0.08;
    if (distance([0, 1, 2].map((k) => read(strip, u, v, k)) as Rgb, paper) * 160 / (luma(...paper) + 10) < 18) same++;
  }
  return same > count * 0.45;
}

/** Whether the edge goes on from side to side, and not just along a drawing in the middle. */
function crosses(strip: Strip, curve: Level, { left, right }: LabelBox, enough: number) {
  const count = 40, from = left.u + 0.06, span = right.u - left.u - 0.12, d = 3 / strip.scale;
  const axis = curve.inner.map((value, k) => value - curve.outer[k]), size = axis.reduce((sum, value) => sum + value * value, 0);
  let held = 0;
  for (let i = 0; i < count; i++) {
    const u = from + span * i / (count - 1), v = heightAt(curve, u);
    let change = 0;
    // The curve is not settled yet: towards the sides it may still be some pixels off.
    for (let j = -4; j <= 4; j++) {
      const at = v + 1.5 * j * d * (0.4 + 0.6 * Math.abs(u));
      let step = 0;
      for (let k = 0; k < 3; k++) step += axis[k] * (read(strip, u, at + d, k) - read(strip, u, at - d, k));
      change = Math.max(change, step);
    }
    if (change > size * 0.25) held++;
  }
  return held >= count * enough;
}

/** Lets the edge follow the paper by a few pixels, smoothly. */
function follow(strip: Strip, curve: Level, { left, right }: LabelBox): Curve {
  const count = 41, px = 1 / strip.scale, shifts: number[] = [];
  const axis = curve.inner.map((value, k) => value - curve.outer[k]);
  for (let i = 0; i < count; i++) {
    const u = clamp(i / (count - 1) * 2 - 1, left.u + 0.03, right.u - 0.03), v = heightAt(curve, u);
    let best = 0, most = 0;
    for (let d = -7; d <= 7; d++) {
      let change = 0;
      for (let k = 0; k < 3; k++) for (const j of [1, 2]) change += axis[k] * (read(strip, u, v + (d + j) * px, k) - read(strip, u, v + (d - j) * px, k));
      if (change > most) { most = change; best = d; }
    }
    shifts.push(best * px);
  }
  const steady = shifts.map((_, i) => quantile(shifts.slice(Math.max(0, i - 4), i + 5), 0.5));
  const bend = steady.map((_, i) => { const near = steady.slice(Math.max(0, i - 2), i + 3); return near.reduce((a, b) => a + b) / near.length; });
  return { v: curve.v, sag: curve.sag, slope: curve.slope, bend };
}

/** The label seen from the front, as large as the photo allows. */
export function unroll(photo: Pixels, { frame }: Silhouette, { top, bottom, left, right }: LabelBox, maximum = 700, radius?: (v: number) => number): { image: Pixels; arc: number } {
  const px = 1 / 110, inset = 2 * px;
  const angle = ({ u, lean, open }: Edge, side: number, f: number) =>
    Math.asin(clamp(u + lean * (f - 0.5) + (open ? 0 : side * 1.5 * inset), -1, 1));
  const arc = angle(right, -1, 0.5) - angle(left, 1, 0.5), tall = bottom.v - top.v - 2 * inset;
  const width = Math.round(Math.min(maximum, Math.max(320, arc * frame.radius * 1.25))), height = Math.round(width * tall / arc);
  const out = new Uint8ClampedArray(width * height * 4), color = [0, 0, 0];
  const taps = Math.max(1, Math.min(4, Math.round(arc * frame.radius / width)));
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const sum = [0, 0, 0];
    for (let j = 0; j < taps; j++) for (let i = 0; i < taps; i++) {
      const f = (y + (j + 0.5) / taps) / height, a = angle(left, 1, f), b = angle(right, -1, f);
      const u = Math.sin(a + (b - a) * (x + (i + 0.5) / taps) / width);
      const v = (heightAt(top, u) + inset) * (1 - f) + (heightAt(bottom, u) - inset) * f;
      sample(photo, ...toPhoto(frame, radius ? u * radius(v) : u, v), color);
      for (let k = 0; k < 3; k++) sum[k] += color[k];
    }
    const p = (y * width + x) * 4;
    for (let k = 0; k < 3; k++) out[p + k] = sum[k] / taps / taps;
    out[p + 3] = 255;
  }
  return { image: { data: out, width, height }, arc };
}

/** The colour that covers most of the label. */
function commonColour({ data }: Pixels): Rgb {
  const bins = new Map<number, [number, number, number, number]>();
  for (let p = 0; p < data.length; p += 28) {
    const key = (data[p] >> 4) << 8 | (data[p + 1] >> 4) << 4 | data[p + 2] >> 4, bin = bins.get(key) ?? [0, 0, 0, 0];
    for (let k = 0; k < 3; k++) bin[k] += data[p + k];
    bin[3]++;
    bins.set(key, bin);
  }
  const [r, g, b, count] = [...bins.values()].sort((a, b) => b[3] - a[3])[0];
  return [r / count, g / count, b / count];
}

/** Cuts off what is left of the glass along the borders. Only what ends before clean paper starts: never the drawing. */
export function trim({ data, width, height }: Pixels, share = 0.07, allowed = 0.03, sidesOnly = false): Pixels & { left: number; top: number } {
  /** Lines to take off one border; `at` gives the pixel `depth` lines in. */
  const extra = (count: number, most: number, at: (depth: number, along: number) => number) => {
    const odd = new Uint16Array(most + 1);
    for (let i = 0; i < count; i++) {
      const near = Array.from({ length: 3 * most }, (_, depth) => at(depth, i)).sort((a, b) => luma(data[a], data[a + 1], data[a + 2]) - luma(data[b], data[b + 1], data[b + 2]));
      const q = near[near.length >> 1];
      for (let depth = 0; depth <= most; depth++) {
        const p = at(depth, i);
        if (Math.abs(data[p] - data[q]) + Math.abs(data[p + 1] - data[q + 1]) + Math.abs(data[p + 2] - data[q + 2]) > 90) odd[depth]++;
      }
    }
    // Past the deepest line that is mostly something else, if there is one.
    const from = odd.reduce((last, many, depth) => many > count * 0.6 ? depth + 1 : last, 0), clean = odd.findIndex((many, depth) => depth >= from && many <= count * allowed);
    return clean < 0 ? 0 : clean;
  };
  const index = (x: number, y: number) => (y * width + x) * 4, deep = Math.round(width * share);
  // On a low strip that would already be its text.
  const flat = Math.min(deep, Math.round(height * 0.1));
  const top = sidesOnly ? 0 : extra(width, flat, (depth, i) => index(i, depth)), bottom = sidesOnly ? 0 : extra(width, flat, (depth, i) => index(i, height - 1 - depth));
  const left = extra(height, deep, (depth, i) => index(depth, i)), right = extra(height, deep, (depth, i) => index(width - 1 - depth, i));
  const w = width - left - right, h = height - top - bottom, out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) out.set(data.subarray(index(left, y + top), index(left + w, y + top)), y * w * 4);
  return { data: out, width: w, height: h, left, top };
}

/** Evens out the light that falls across the paper, and its tint near the sides, without touching the drawing. */
export function evenLight(label: Pixels) {
  const { data, width, height } = label, paper = commonColour(label), target = luma(...paper);
  // A smooth surface for each channel over the paper, fitted where the colour is that of the paper. The sides turn away
  // from the light faster than the rest: hence the higher powers of x.
  const n = 9, points: { basis: number[]; values: number[] }[] = [];
  const basis = (x: number, y: number) => [1, x, y, x * x, x * y, y * y, x ** 3, x ** 4, x ** 8];
  for (let y = 2; y < height; y += 5) for (let x = 2; x < width; x += 5) {
    const p = (y * width + x) * 4, ratio = luma(data[p], data[p + 1], data[p + 2]) / target, side = Math.abs(x / width * 2 - 1);
    if (ratio < 0.5 || ratio > 1.6) continue;
    if (Math.hypot(data[p] / ratio - paper[0], data[p + 1] / ratio - paper[1], data[p + 2] / ratio - paper[2]) > 22 + 28 * side ** 4) continue;
    points.push({ basis: basis(x / width * 2 - 1, y / height * 2 - 1), values: paper.map((value, k) => Math.log(Math.max(1, data[p + k]) / Math.max(1, value))) });
  }
  if (points.length < width * height / 25 * 0.25) return;
  const fits = [0, 1, 2].map((k) => {
    let fit = new Array<number>(n).fill(0);
    for (let round = 0; round < 6; round++) {
      const m = Array.from({ length: n }, (_, i) => Array.from({ length: n + 1 }, (_, j) => i === j ? 1e-2 : 0));
      for (const { basis: row, values } of points) {
        const rest = values[k] - row.reduce((sum, item, i) => sum + item * fit[i], 0);
        const w = round ? 1 / (1 + (rest / 0.05) ** 2) ** 2 : 1;
        for (let i = 0; i < n; i++) { for (let j = 0; j < n; j++) m[i][j] += w * row[i] * row[j]; m[i][n] += w * row[i] * values[k]; }
      }
      for (let i = 0; i < n; i++) {
        for (let r = 0; r < n; r++) if (r !== i) {
          const f = m[r][i] / m[i][i];
          for (let j = i; j <= n; j++) m[r][j] -= f * m[i][j];
        }
      }
      fit = m.map((row, i) => row[n] / row[i]);
    }
    return fit;
  });
  for (let x = 0; x < width; x++) for (let y = 0; y < height; y++) {
    const p = (y * width + x) * 4, row = basis(x / width * 2 - 1, y / height * 2 - 1);
    for (let k = 0; k < 3; k++) data[p + k] *= clamp(Math.exp(0.92 * (fits[k][0] - row.reduce((sum, item, i) => sum + item * fits[k][i], 0))), 0.72, 1.7);
  }
  evenSides(label, paper);
}

/** What the surface leaves at the sides: a paler or warmer strip where the paper turns away. Light papers only. */
function evenSides({ data, width, height }: Pixels, paper: Rgb) {
  if (luma(...paper) < 130) return;
  const reach = Math.round(width * 0.2), at = (x: number, y: number) => (y * width + x) * 4;
  for (const column of [(d: number) => d, (d: number) => width - 1 - d]) {
    const gains: Rgb[] = [];
    for (let d = 0; d < reach; d++) {
      const x = column(d), rows = Array.from({ length: height >> 2 }, (_, i) => at(x, i * 4));
      const seen = [0, 1, 2].map((k) => quantile(rows.map((p) => data[p + k]), 0.6)) as Rgb;
      const alike = rows.filter((p) => Math.hypot(data[p] - seen[0], data[p + 1] - seen[1], data[p + 2] - seen[2]) < 36).length;
      const gain = paper.map((value, k) => value / Math.max(1, seen[k])) as Rgb;
      // Where the paper is not most of the column, this says nothing.
      gains.push(alike > rows.length * 0.5 && gain.every((value) => value > 0.7 && value < 1.8) ? gain : [1, 1, 1]);
    }
    for (let d = 0; d < reach; d++) {
      const near = gains.slice(Math.max(0, d - 2), d + 3), fade = Math.min(1, 2 - 2 * d / reach);
      const gain = [0, 1, 2].map((k) => 1 + fade * (near.reduce((sum, item) => sum + item[k], 0) / near.length - 1));
      for (let y = 0; y < height; y++) for (let k = 0; k < 3; k++) data[at(column(d), y) + k] *= gain[k];
    }
  }
}

/** Whether letters or drawings run into the top or the bottom: then the label was cut short. */
export function cutsDrawing({ data, width, height }: Pixels) {
  // Many strokes, and not one line or one spot; a fringe of glass does not reach as far in as letters do.
  const strokes = (y: number) => {
    const row = Array.from({ length: Math.round(width * 0.8) }, (_, i) => (y * width + Math.round(width * 0.1) + i) * 4);
    // Against the paper around it: light falls unevenly across a label.
    const reach = Math.round(width * 0.08), light = row.map((p) => luma(data[p], data[p + 1], data[p + 2]));
    const other = light.map((value, i) => Math.abs(value - quantile(light.slice(Math.max(0, i - reach), i + reach + 1), 0.5)) > 36);
    return other.filter(Boolean).length > row.length * 0.12 && other.filter((one, i) => one && !other[i - 1]).length > 4;
  };
  return [(part: number) => part, (part: number) => 1 - part].some((from) => [0.012, 0.025].every((part) => strokes(Math.min(height - 1, Math.round(height * from(part))))));
}

/** A label has something printed on it: a plain patch is a reflection. */
export function isPrinted({ data, width, height }: Pixels, least = 0.015) {
  const step = Math.max(2, Math.round(width / 120)), light = (x: number, y: number) => { const p = (y * width + x) * 4; return luma(data[p], data[p + 1], data[p + 2]); };
  let count = 0, printed = 0;
  for (let y = Math.round(height * 0.1); y < height * 0.9; y += 2) for (let x = Math.round(width * 0.1); x < width * 0.9 - step; x += 2) {
    count++;
    if (Math.abs(light(x, y) - light(x + step, y)) > 18) printed++;
  }
  return printed > count * least;
}

/** Whether there are lines of text or bars: many strokes in a row, while reflections on glass are few and long. */
export function isWritten({ data, width, height }: Pixels) {
  const step = Math.max(2, Math.round(width / 100)), light = (x: number, y: number) => { const p = (y * width + x) * 4; return luma(data[p], data[p + 1], data[p + 2]); };
  let rows = 0, written = 0;
  for (let y = 2; y < height - 2; y += 2) {
    let strokes = 0, last = 0;
    for (let x = Math.round(width * 0.1); x < width * 0.9 - step; x++) {
      const change = light(x + step, y) - light(x, y);
      if (Math.abs(change) > 18 && Math.sign(change) !== last) { strokes++; last = Math.sign(change); }
    }
    rows++;
    if (strokes > 7) written++;
  }
  return written > rows * 0.14;
}

/** Whether light paper reaches both sides: a dark corner is background or a finger. */
export function wholeSides(label: Pixels) {
  const { data, width, height } = label, light = luma(...commonColour(label));
  if (light < 130) return true;
  return [0.015, 0.985].every((x) => {
    let dark = 0;
    for (let y = 0; y < height; y++) {
      const p = (y * width + Math.round(x * width)) * 4;
      if (luma(data[p], data[p + 1], data[p + 2]) < light * 0.5) dark++;
    }
    return dark < height * 0.1;
  });
}

/** A label photographed in the dark would only be a black patch. */
export const tooDark = ({ data }: Pixels, least = 140) => {
  const lights: number[] = [];
  for (let p = 0; p < data.length; p += 68) lights.push(luma(data[p], data[p + 1], data[p + 2]));
  return quantile(lights, 0.995) < least;
};
