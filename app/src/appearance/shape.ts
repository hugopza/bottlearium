// Finds a label that is not a rectangle: whatever on the bottle clearly is not its glass, if it has the outline of a label.
import { clamp, luma, quantile } from './image.ts';
import type { Pixels, Rgb } from './image.ts';
import { goesOn, heightAt } from './label.ts';
import type { Curve, LabelBox, Strip } from './label.ts';
import type { Silhouette } from './silhouette.ts';

/** Closed outlines, as points on the bottle (`u`, `v`). */
export type Outlines = [number, number][][];
export type ShapedBox = LabelBox & { outlines: Outlines };

const CELL = 0.025, SIDE = 0.97;
type Grid = { width: number; height: number; top: number };
type Bits = Uint8Array;

/** The strip in small cells, only where the bottle faces the camera. */
function cells(strip: Strip): Grid & { colour: Float32Array; gain: number } {
  const width = Math.round(2 * SIDE / CELL) + 1, height = Math.floor(strip.height / strip.scale / CELL), colour = new Float32Array(width * height * 3);
  const half = (strip.width - 1) / 2, reach = Math.max(1, Math.floor(CELL * strip.scale / 2));
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const cx = Math.round(half + (x * CELL - SIDE) * strip.scale), cy = Math.round((y + 0.5) * CELL * strip.scale);
    let count = 0;
    for (let j = -reach; j <= reach; j++) for (let i = -reach; i <= reach; i++) {
      if (cy + j < 0 || cy + j >= strip.height) continue;
      const p = ((cy + j) * strip.width + cx + i) * 3;
      for (let k = 0; k < 3; k++) colour[(y * width + x) * 3 + k] += strip.data[p + k];
      count++;
    }
    for (let k = 0; k < 3; k++) colour[(y * width + x) * 3 + k] /= Math.max(1, count);
  }
  // In a dark photo every difference is smaller.
  const lights = Array.from({ length: width * height }, (_, p) => luma(colour[p * 3], colour[p * 3 + 1], colour[p * 3 + 2])), gain = clamp(200 / Math.max(1, quantile(lights, 0.95)), 1, 2.5);
  for (let i = 0; i < colour.length; i++) colour[i] *= gain;
  return { width, height, top: strip.top, colour, gain };
}

/**
 * How unlike the glass each cell is. Reflections run along the bottle: at one `u`, glass looks like the glass above and
 * below it, whatever it looks like elsewhere.
 */
function unlikeGlass({ width, height, colour }: Grid & { colour: Float32Array }, glass: [number, number][]) {
  const far = new Float32Array(width * height).fill(1e9), rows = glass.flatMap(([from, to]) => Array.from({ length: Math.max(0, to - from) }, (_, i) => from + i));
  for (let x = 0; x < width; x++) {
    const seen: Rgb[] = [];
    for (const y of rows) for (let i = -3; i <= 3; i++) if (x + i >= 0 && x + i < width) {
      const p = (y * width + x + i) * 3;
      const color: Rgb = [colour[p], colour[p + 1], colour[p + 2]];
      if (!seen.some((one) => Math.hypot(one[0] - color[0], one[1] - color[1], one[2] - color[2]) < 5)) seen.push(color);
    }
    for (let y = 0; y < height; y++) {
      const p = (y * width + x) * 3;
      let best = 1e9;
      for (const one of seen) {
        const r = colour[p] - one[0], g = colour[p + 1] - one[1], b = colour[p + 2] - one[2], light = 0.3 * r + 0.59 * g + 0.11 * b;
        // Glass gets lighter and darker more easily than it changes its colour.
        best = Math.min(best, Math.hypot(r - light, g - light, b - light) * 1.3 + Math.abs(light) * 0.75);
      }
      far[y * width + x] = best;
    }
  }
  return far;
}

/** The most common colours in the middle that are not those of the glass. */
function papers({ width, height, colour }: Grid & { colour: Float32Array }, far: Float32Array, from: number, to: number) {
  const bins = new Map<number, number[]>();
  for (let y = from; y < Math.min(to, height); y++) for (let x = Math.round(width * 0.15); x < width * 0.85; x++) {
    const p = y * width + x, key = (colour[p * 3] >> 5) << 12 | (colour[p * 3 + 1] >> 5) << 6 | colour[p * 3 + 2] >> 5;
    bins.get(key)?.push(p) ?? bins.set(key, [p]);
  }
  const found: Rgb[] = [];
  for (const bin of [...bins.values()].sort((a, b) => b.length - a.length).slice(0, 8)) {
    if (found.length === 3 || bin.length < 80 || quantile(bin.map((p) => far[p]), 0.5) < 25) continue;
    const mean = [0, 1, 2].map((k) => bin.reduce((sum, p) => sum + colour[p * 3 + k], 0) / bin.length) as Rgb;
    if (found.every((one) => Math.hypot(one[0] - mean[0], one[1] - mean[1], one[2] - mean[2]) > 45)) found.push(mean);
  }
  return found;
}

/** Zero for the very paper, and less the more a cell differs from it. A shadow counts for less than another colour. */
function likePaper({ width, height, colour }: Grid & { colour: Float32Array }, paper: Rgb) {
  return Float32Array.from({ length: width * height }, (_, p) => {
    const r = colour[p * 3] - paper[0], g = colour[p * 3 + 1] - paper[1], b = colour[p * 3 + 2] - paper[2], light = 0.3 * r + 0.59 * g + 0.11 * b;
    return -Math.hypot(r - light, g - light, b - light) * 1.3 - Math.abs(light) * 0.6;
  });
}

/** Share of the cells within `radius` that are set, compared with `share`. */
function gather(bits: Bits, { width, height }: Grid, radius: number, share: number): Bits {
  const sum = new Int32Array((width + 1) * (height + 1)), out = new Uint8Array(bits.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    sum[(y + 1) * (width + 1) + x + 1] = bits[y * width + x] + sum[y * (width + 1) + x + 1] + sum[(y + 1) * (width + 1) + x] - sum[y * (width + 1) + x];
  }
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const x0 = Math.max(0, x - radius), x1 = Math.min(width, x + radius + 1), y0 = Math.max(0, y - radius), y1 = Math.min(height, y + radius + 1);
    const inside = sum[y1 * (width + 1) + x1] - sum[y0 * (width + 1) + x1] - sum[y1 * (width + 1) + x0] + sum[y0 * (width + 1) + x0];
    out[y * width + x] = Number(inside > (x1 - x0) * (y1 - y0) * share);
  }
  return out;
}
const grow = (bits: Bits, grid: Grid, radius: number) => gather(bits, grid, radius, 0), shrink = (bits: Bits, grid: Grid, radius: number) => gather(bits, grid, radius, 0.9999);

/** Pieces of equal value, largest first, as lists of cells. */
function pieces(bits: Bits, { width, height }: Grid, value: 0 | 1) {
  const seen = new Uint8Array(bits.length), found: number[][] = [];
  for (let start = 0; start < bits.length; start++) {
    if (seen[start] || bits[start] !== value) continue;
    const piece = [start];
    seen[start] = 1;
    for (let i = 0; i < piece.length; i++) {
      const p = piece[i], x = p % width, y = (p - x) / width;
      for (const n of [x ? p - 1 : -1, x < width - 1 ? p + 1 : -1, y ? p - width : -1, y < height - 1 ? p + width : -1]) {
        if (n >= 0 && !seen[n] && bits[n] === value) { seen[n] = 1; piece.push(n); }
      }
    }
    found.push(piece);
  }
  return found.sort((a, b) => b.length - a.length);
}

/** Fills what the piece surrounds. The sides of the bottle count as closed: a label may go on behind. */
function filled(piece: number[], grid: Grid): Bits {
  const bits = new Uint8Array(grid.width * grid.height);
  for (const p of piece) bits[p] = 1;
  for (const hole of pieces(bits, grid, 0)) {
    let open = false, from = Infinity, to = -Infinity, side = 0;
    for (const p of hole) {
      const y = (p / grid.width) | 0, x = p % grid.width;
      if (!y || y === grid.height - 1) { open = true; break; }
      if (!x || x === grid.width - 1) { side++; from = Math.min(from, y); to = Math.max(to, y); }
    }
    // A notch at the side is glass, unless it is small.
    if (!open && (!side || to - from < 5)) for (const p of hole) bits[p] = 1;
  }
  return bits;
}

/** Area over that of its convex hull. */
function solidity(points: [number, number][], area: number) {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]), chain = (list: [number, number][]) => {
    const hull: [number, number][] = [];
    for (const p of list) {
      while (hull.length > 1) {
        const [a, b] = [hull[hull.length - 2], hull[hull.length - 1]];
        if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0) break;
        hull.pop();
      }
      hull.push(p);
    }
    return hull.slice(0, -1);
  };
  const hull = [...chain(sorted), ...chain(sorted.reverse())];
  const size = Math.abs(hull.reduce((sum, [x, y], i) => { const [a, b] = hull[(i + 1) % hull.length]; return sum + x * b - a * y; }, 0)) / 2;
  return area / Math.max(1, size);
}

/** The outer border of a piece, in order, between its cells. */
function border(bits: Bits, { width, height }: Grid): [number, number][] {
  const at = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height && bits[y * width + x] === 1;
  const first = bits.indexOf(1);
  if (first < 0) return [];
  // Walks along the edges of the cells with the piece on the right hand.
  let x = first % width, y = (first / width) | 0, dx = 1, dy = 0;
  const start = [x, y], points: [number, number][] = [];
  do {
    points.push([x, y]);
    x += dx; y += dy;
    const ahead = (side: 1 | -1) => at(x + (dx + (side > 0 ? -dy : dy) - 1) / 2, y + (dy + (side > 0 ? dx : -dx) - 1) / 2);
    if (ahead(-1)) [dx, dy] = [dy, -dx];
    else if (!ahead(1)) [dx, dy] = [-dy, dx];
  } while ((x !== start[0] || y !== start[1]) && points.length < 8 * (width + height));
  return points;
}

type Found = { bits: Bits; score: number };

/** Whether a piece has the outline of a label, and how surely. */
function judge(bits: Bits, raw: Bits, grid: Grid & { colour: Float32Array }, bare: Float32Array, enough: number, turn: number, part = false): Found | undefined {
  const { width, height, colour } = grid;
  let area = 0, kept = 0, x0 = width, x1 = 0, y0 = height, y1 = 0;
  for (let p = 0; p < bits.length; p++) if (bits[p]) {
    const x = p % width, y = (p / width) | 0;
    area++; kept += raw[p];
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  const wide = (x1 - x0 + 1) * CELL, tall = (y1 - y0 + 1) * CELL;
  if (wide < 0.9 || tall < (part ? 0.3 : 1) || y0 < 2 || y1 > height - 3) return;
  // Letters on bare glass are not paper, and a label has some paper between its letters.
  if (kept < area * enough) return;
  const outer = border(bits, grid), solid = solidity(outer, area);
  if (solid < 0.94) return;
  // Around the bottle, labels are alike on both sides of their middle, which is not always in front.
  const angles = Array.from({ length: width }, (_, x) => Math.asin(x * CELL - SIDE)), centre = (angles[x0] + angles[x1]) / 2;
  const mirrored = (middle: number) => angles.map((angle) => {
    const turned = 2 * middle - angle;
    return Math.abs(turned) > Math.PI / 2 ? -1 : Math.round((Math.sin(turned) + SIDE) / CELL);
  });
  let alike = 0, other: number[] = [];
  const has = (p: number, map: number[]) => { const x = map[p % width]; return x < 0 || x >= width || bits[((p / width) | 0) * width + x] === 1; };
  for (let shift = -turn; shift <= turn + 0.001; shift += 0.04) {
    const map = mirrored(centre + shift);
    let count = 0;
    for (let p = 0; p < bits.length; p++) if (bits[p] && has(p, map)) count++;
    // Turned, less of it can be compared: only when that is clearly better.
    if (count - Math.abs(shift) * area * 0.05 > alike) { alike = count; other = map; }
  }
  if (alike < area * 0.93) return;
  // What only one side has is a reflection or a print next to the label.
  const even = part ? bits : bits.map((bit, p) => Number(bit && has(p, other)));
  const points = border(even, grid);
  // The colour has to change across the border nearly everywhere.
  let sharp = 0, count = 0, glassy = 0;
  const box = (x: number, y: number) => {
    const p = clamp(Math.round(y), 0, height - 1) * width + clamp(Math.round(x), 0, width - 1);
    return [colour[p * 3], colour[p * 3 + 1], colour[p * 3 + 2]];
  };
  for (let i = 0; i < points.length; i++) {
    const [x, y] = points[i];
    if (x < 2 || x > width - 2) continue;
    const [ax, ay] = points[(i + points.length - 4) % points.length], [bx, by] = points[(i + 4) % points.length], n = Math.hypot(bx - ax, by - ay) || 1;
    const nx = -(by - ay) / n, ny = (bx - ax) / n;
    let most = 0;
    for (const d of [1.5, 2.5]) {
      const a = box(x - 0.5 + nx * d, y - 0.5 + ny * d), b = box(x - 0.5 - nx * d, y - 0.5 - ny * d);
      most = Math.max(most, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]));
    }
    count++;
    if (most > 22) sharp++;
    // Past it there is glass, not more of a larger label.
    if (bare[clamp(Math.round(y - 0.5 - ny * 2.5), 0, height - 1) * width + clamp(Math.round(x - 0.5 - nx * 2.5), 0, width - 1)] < 40) glassy++;
  }
  const firm = sharp / Math.max(1, count);
  if (count < 20 || firm < 0.95 || glassy < count * 0.73) return;
  return { bits: even, score: firm + alike / area + solid + kept / area + 0.15 * Math.min(3, tall) + 0.2 * wide };
}

/** Cells in both over cells in either. */
function overlap(a: Bits, b: Bits) {
  let both = 0, either = 0;
  for (let p = 0; p < a.length; p++) { both += a[p] & b[p]; either += a[p] | b[p]; }
  return both / Math.max(1, either);
}

/** Few points, none further than `reach` cells from the border. */
function simple(points: [number, number][], reach: number): [number, number][] {
  const keep = (a: number, b: number): number[] => {
    let far = -1, gap = reach;
    const [ax, ay] = points[a], [bx, by] = points[b % points.length], n = Math.hypot(bx - ax, by - ay);
    for (let i = a + 1; i < b; i++) {
      const [x, y] = points[i], d = n ? Math.abs((x - ax) * (by - ay) - (y - ay) * (bx - ax)) / n : Math.hypot(x - ax, y - ay);
      if (d > gap) { gap = d; far = i; }
    }
    return far < 0 ? [a] : [...keep(a, far), ...keep(far, b)];
  };
  const half = points.length >> 1;
  return [...keep(0, half), ...keep(half, points.length)].map((i) => points[i]);
}

/** Rounds off the steps of the cells. */
function smooth(points: [number, number][], reach: number): [number, number][] {
  const n = points.length;
  return points.map((_, i) => {
    let x = 0, y = 0, weight = 0;
    for (let j = -reach; j <= reach; j++) {
      const w = reach + 1 - Math.abs(j), [a, b] = points[(i + j + n) % n];
      x += a * w; y += b * w; weight += w;
    }
    return [x / weight, y / weight];
  });
}

/** `sag` tells how far a level line hangs in the middle at each height. In a close photo the label is expected in the middle. */
export function findShape(strip: Strip, { frame, body }: Silhouette, sag: (v: number) => number, close = false): ShapedBox | undefined {
  if (frame.radius < 40) return;
  const grid = cells(strip), row = (v: number) => clamp(Math.round((v - strip.top) / CELL), 0, grid.height);
  const above: [number, number] = close ? [row(strip.top) + 1, row(strip.top) + 7] : [row(Math.max(frame.top, body[0] - 0.3)), row(body[0] + 0.02)];
  const below: [number, number] = close ? [grid.height - 7, grid.height - 1] : [row(frame.base - 0.75), row(frame.base - 0.4)];
  const lowest: [number, number] = close ? below : [row(frame.base - 0.4), row(frame.base - 0.2)];
  const from = close ? 0 : above[0], to = close ? grid.height : row(frame.base - 0.12);
  const all: (Found & { parts: Found[] })[] = [];
  const bare = unlikeGlass(grid, [above, below, lowest]);
  const look = (value: Float32Array, limits: number[], enough: number) => {
    for (let y = 0; y < grid.height; y++) if (y < from || y >= to) value.fill(-1e9, y * grid.width, (y + 1) * grid.width);
    for (const limit of limits) {
      const raw = Uint8Array.from(value, (item) => Number(item > limit));
      const joined = shrink(grow(raw, grid, 2), grid, 2), found: Found[] = [];
      for (const piece of pieces(joined, grid, 1).slice(0, 3)) {
        if (piece.length < 200) break;
        const whole = filled(piece, grid), open = grow(shrink(whole, grid, 3), grid, 3), main = pieces(open, grid, 1)[0];
        if (!main) continue;
        const one = judge(filled(main, grid), raw, grid, bare, enough, close ? 0.08 : 0.2, found.length > 0);
        if (one) found.push(one);
      }
      if (found.length) all.push({ ...found[0], score: found[0].score + 0.1 * (found.length - 1), parts: found });
    }
  };
  // Two ways to tell the label: it is not glass, or it is all of one paper.
  for (const glass of [[above, below], [above], [below], ...(close ? [] : [[above, lowest]])]) look(unlikeGlass(grid, glass), [16, 24, 36, 52], 0.72);
  for (const paper of papers(grid, unlikeGlass(grid, [above]), from, to)) {
    const like = likePaper(grid, paper);
    // By the sides, a reflection may well have the colour of the paper.
    for (let p = 0; p < like.length; p++) if (bare[p] < 16 && Math.abs((p % grid.width) * CELL - SIDE) > 0.7) like[p] = -1e9;
    look(like, [-24, -36, -50], 0.4);
  }
  // The end of a label is there however it is looked for; a reflection comes and goes.
  const best = all.sort((a, b) => b.score - a.score).find((one) => all.some((other) => other !== one && overlap(one.bits, other.bits) > 0.92));
  if (!best) return;
  // What most ways of looking take for paper.
  const alike = all.filter((other) => overlap(best.bits, other.bits) > 0.92);
  const agreed = best.bits.map((_, p) => Number(alike.reduce((sum, { bits }) => sum + bits[p], 0) > alike.length * 0.5));
  // Where the label seems to go on behind the bottle by a narrow piece only, that is a reflection.
  const tall = (x: number) => { let sum = 0; for (let y = 0; y < grid.height; y++) sum += agreed[y * grid.width + x]; return sum; };
  for (const step of [1, -1]) {
    const side = step > 0 ? 0 : grid.width - 1;
    if (!tall(side)) continue;
    for (let i = 0; i < 6 && tall(side + step * i) < 0.55 * tall(side + step * (i + 6)); i++) for (let y = 0; y < grid.height; y++) agreed[y * grid.width + side + step * i] = 0;
  }
  const highest = Math.max(...Array.from({ length: grid.width }, (_, x) => tall(x)));
  // A firm edge just before the very side is the end of the paper; what follows is the rim of the glass.
  for (const step of [1, -1]) {
    const side = step > 0 ? 0 : grid.width - 1;
    // An oval has only its tip there.
    if (tall(side) < 0.6 * highest) continue;
    for (let i = 5; i >= 0; i--) {
      let firm = 0, count = 0;
      for (let y = 0; y < grid.height; y++) {
        const p = y * grid.width + side + step * i, q = p + 2 * step;
        if (!agreed[p] || !agreed[q]) continue;
        count++;
        if (Math.hypot(grid.colour[p * 3] - grid.colour[q * 3], grid.colour[p * 3 + 1] - grid.colour[q * 3 + 1], grid.colour[p * 3 + 2] - grid.colour[q * 3 + 2]) > 60) firm++;
      }
      if (firm < count * 0.7) continue;
      for (let x = 0; x < i + 2; x++) for (let y = 0; y < grid.height; y++) agreed[y * grid.width + side + step * x] = 0;
      break;
    }
  }
  best.parts[0] = { ...best.parts[0], bits: grow(shrink(agreed, grid, 3), grid, 3) };
  // A little inwards, so that no glass comes along.
  const outlines = best.parts.map(({ bits }) => simple(smooth(border(shrink(bits, grid, 1), grid), 3), 0.35)
    .map(([x, y]): [number, number] => [clamp(x === 0 ? -0.985 : (x - 0.5) * CELL - SIDE, -0.985, 0.985), strip.top + y * CELL]));
  const ends = outlines.flat(), flat = ends.map(([u, v]) => v + sag(v) * (1 - Math.sqrt(1 - u * u)));
  const top = Math.min(...flat), bottom = Math.max(...flat), left = Math.min(...ends.map(([u]) => u)), right = Math.max(...ends.map(([u]) => u));
  // No label goes down to the very base: the drink came along.
  if (!close && frame.base - bottom < 0.4) return;
  const edge = (u: number) => ({ u, lean: 0, open: true });
  const inside: number[] = [];
  for (let p = 0; p < best.bits.length; p++) if (best.bits[p]) inside.push(p);
  const paper = [0, 1, 2].map((k) => quantile(inside.map((p) => grid.colour[p * 3 + k] / grid.gain), 0.6)) as Rgb;
  return { top: { v: top, sag: sag(top), slope: 0 }, bottom: { v: bottom, sag: sag(bottom), slope: 0 }, left: edge(left), right: edge(right), score: best.score, paper, outlines };
}

/** The part of a four-sided label that is paper: a band of bare glass across it means that it ends there. */
export function withoutGlass(strip: Strip, { frame, body }: Silhouette, box: LabelBox): LabelBox | undefined {
  const grid = cells(strip), row = (v: number) => clamp(Math.round((v - strip.top) / CELL), 0, grid.height), { top, bottom, left, right } = box;
  const above: [number, number] = [row(Math.max(frame.top, body[0] - 0.3)), row(Math.min(top.v, top.v - top.sag) - 0.08)];
  const below: [number, number] = [row(Math.max(bottom.v, bottom.v - bottom.sag) + 0.1), row(frame.base - 0.4)];
  if (above[1] - above[0] < 4 && below[1] - below[0] < 4) return box;
  const far = unlikeGlass(grid, [above, below]), steps = Math.max(8, Math.round((bottom.v - top.v) / CELL)), glass: boolean[] = [];
  for (let i = 0; i <= steps; i++) {
    let bare = 0;
    for (let j = 0; j < 31; j++) {
      const u = left.u + 0.1 + (right.u - left.u - 0.2) * j / 30, v = heightAt(top, u) * (1 - i / steps) + heightAt(bottom, u) * i / steps;
      if (far[Math.min(grid.height - 1, row(v)) * grid.width + clamp(Math.round((u + SIDE) / CELL), 0, grid.width - 1)] < 14) bare++;
    }
    glass.push(bare >= 31 * 0.85);
  }
  // The longest stretch between bands of glass.
  let start = 0, best = [0, steps], long = 0, cut = false;
  for (let i = 0; i <= steps + 1; i++) {
    const band = i <= steps && glass[i] && (glass[i + 1] || glass[i - 1]);
    if (!band && i <= steps) continue;
    if (band) cut = true;
    if (i - start > long) { long = i - start; best = [start, i]; }
    start = i + 1;
  }
  if (!cut) return box;
  const between = (f: number): Curve => ({ v: top.v + (bottom.v - top.v) * f, sag: top.sag + (bottom.sag - top.sag) * f, slope: top.slope + (bottom.slope - top.slope) * f });
  if (long * CELL < 0.6) return;
  const short = { ...box, top: best[0] ? between((best[0] + 0.5) / steps) : top, bottom: best[1] < steps ? between((best[1] - 1.5) / steps) : bottom };
  // A band as clear as the rest of the label was not glass.
  return goesOn(strip, box, short.top, -1) || goesOn(strip, box, short.bottom, 1) ? box : short;
}

/** Whether both sides of the label, from top to bottom, are something else than the glass above and below it. */
export function coversSides(strip: Strip, { frame }: Silhouette, { top, bottom, left, right }: LabelBox) {
  const grid = cells(strip), row = (v: number) => clamp(Math.round((v - strip.top) / CELL), 0, grid.height);
  const above: [number, number] = [row(Math.max(frame.top, top.v - 0.6)), row(Math.min(top.v, top.v - top.sag) - 0.08)];
  const below: [number, number] = [row(Math.max(bottom.v, bottom.v - bottom.sag) + 0.1), row(Math.min(frame.base, bottom.v + 0.7))];
  const far = unlikeGlass(grid, [above, below]);
  return [[left.u + 0.02, left.u + 0.14], [right.u - 0.14, right.u - 0.02]].every(([from, to]) => {
    let paper = 0;
    for (let i = 0; i < 6; i++) for (let j = 0; j < 40; j++) {
      const u = from + (to - from) * i / 5, f = (j + 0.5) / 40, v = heightAt(top, u) * (1 - f) + heightAt(bottom, u) * f;
      if (far[Math.min(grid.height - 1, row(v)) * grid.width + clamp(Math.round((u + SIDE) / CELL), 0, grid.width - 1)] > 16) paper++;
    }
    return paper > 240 * 0.8;
  });
}

/** The outlines on the unrolled label, as fractions of its width and height from the top left corner. */
export function onLabel({ top, bottom, left, right, outlines }: ShapedBox): { outlines: Outlines; oval: boolean } {
  const from = Math.asin(left.u), arc = Math.asin(right.u) - from, part = (value: number) => +clamp(value, 0, 1).toFixed(4);
  const placed = outlines.map((outline) => outline.map(([u, v]) => {
    const start = heightAt(top, u);
    return [part((Math.asin(u) - from) / arc), part((v - start) / (heightAt(bottom, u) - start))] as [number, number];
  })), ovals = placed.map(oval);
  return { outlines: placed.map((outline, i) => ovals[i] ?? outline), oval: Boolean(ovals[0]) };
}

/** An oval is told from its parts: what sticks out of it is the print or the reflection next to it. */
function oval(outline: [number, number][]) {
  const points = outline.flatMap(([ax, ay], i) => {
    const [bx, by] = outline[(i + 1) % outline.length], n = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) / 0.01));
    return Array.from({ length: n }, (_, j) => [ax + (bx - ax) * j / n - 0.5, ay + (by - ay) * j / n - 0.5]);
  });
  for (const used of [points, points.filter(([x]) => Math.abs(x) < 0.33)]) {
    const found = fitOval(points, used);
    if (found) return found;
  }
}

function fitOval(points: number[][], used: number[][]) {
  // a x² + b y² + c x + d y = 1, with less and less weight for the points that do not follow.
  let fit = [4, 4, 0, 0];
  const off = ([x, y]: number[]) => (fit[0] * x * x + fit[1] * y * y + fit[2] * x + fit[3] * y - 1) / 2;
  for (let round = 0; round < 12; round++) {
    const m = Array.from({ length: 4 }, () => [0, 0, 0, 0, 0]);
    for (const point of used) {
      const [x, y] = point, row = [x * x, y * y, x, y], w = round ? 1 / (1 + (off(point) / 0.03) ** 2) ** 2 : 1;
      for (let i = 0; i < 4; i++) { for (let j = 0; j < 4; j++) m[i][j] += w * row[i] * row[j]; m[i][4] += w * row[i]; }
    }
    for (let i = 0; i < 4; i++) for (let r = 0; r < 4; r++) if (r !== i) {
      const f = m[r][i] / (m[i][i] || 1e-9);
      for (let j = i; j <= 4; j++) m[r][j] -= f * m[i][j];
    }
    fit = m.map((row, i) => row[4] / (row[i] || 1e-9));
  }
  if (!(fit[0] > 0 && fit[1] > 0)) return;
  const x = -fit[2] / fit[0] / 2, y = -fit[3] / fit[1] / 2, size = 1 + fit[0] * x * x + fit[1] * y * y, a = Math.sqrt(size / fit[0]) - 0.008, b = Math.sqrt(size / fit[1]) - 0.008;
  // Its very sides may be hidden by reflections, but the rest has to follow.
  const middle = points.filter(([px]) => Math.abs(px - x) < a * 0.8), follow = middle.filter((point) => Math.abs(off(point)) < 0.03).length;
  const all = points.filter((point) => Math.abs(off(point)) < 0.03).length;
  if (all < points.length * 0.75 && (a > 0.53 || b > 0.53 || follow < middle.length * 0.7 || follow < points.length * 0.4)) return;
  return Array.from({ length: 72 }, (_, i): [number, number] => {
    const turn = i / 36 * Math.PI;
    return [+clamp(x + 0.5 + a * Math.cos(turn), 0, 1).toFixed(4), +clamp(y + 0.5 + b * Math.sin(turn), 0, 1).toFixed(4)];
  });
}

/** The same outlines after cutting the borders of the label. */
export const cutOutlines = (outlines: Outlines, from: Pixels, to: Pixels & { left: number; top: number }): Outlines => outlines.map((outline) =>
  outline.map(([x, y]) => [+clamp((x * from.width - to.left) / to.width, 0, 1).toFixed(4), +clamp((y * from.height - to.top) / to.height, 0, 1).toFixed(4)]));

/** Paints over what lies outside the outlines with the nearest paper: whoever ignores them sees no glass either. */
export function coverOutside({ data, width, height }: Pixels, outlines: Outlines) {
  const inside = new Uint8Array(width * height), nearest = new Int32Array(width * height).fill(-1);
  for (let y = 0; y < height; y++) for (const outline of outlines) {
    const line = (y + 0.5) / height, cuts: number[] = [];
    outline.forEach(([ax, ay], i) => {
      const [bx, by] = outline[(i + 1) % outline.length];
      if (ay <= line !== by <= line) cuts.push(ax + (bx - ax) * (line - ay) / (by - ay));
    });
    cuts.sort((a, b) => a - b);
    for (let i = 0; i + 1 < cuts.length; i += 2) inside.fill(1, y * width + Math.round(cuts[i] * width), y * width + Math.round(cuts[i + 1] * width));
  }
  // Two passes carry the nearest inner pixel to every outer one. A few pixels in, the paper is clean.
  const depth = 3, deep = (x: number, y: number) => [[-depth, 0], [depth, 0], [0, -depth], [0, depth]].every(([dx, dy]) => {
    const a = x + dx, b = y + dy;
    return a < 0 || b < 0 || a >= width || b >= height || inside[b * width + a];
  });
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (inside[y * width + x] && deep(x, y)) nearest[y * width + x] = y * width + x;
  const gap = (p: number, x: number, y: number) => p < 0 ? Infinity : (p % width - x) ** 2 + (((p / width) | 0) - y) ** 2;
  const pass = (ys: number[], xs: number[], d: number) => {
    for (const y of ys) for (const x of xs) {
      let best = nearest[y * width + x], least = gap(best, x, y);
      for (const [a, b] of [[x - d, y], [x, y - d], [x - d, y - d], [x + d, y - d]]) {
        if (a < 0 || b < 0 || a >= width || b >= height) continue;
        const other = nearest[b * width + a], far = gap(other, x, y);
        if (far < least) { least = far; best = other; }
      }
      nearest[y * width + x] = best;
    }
  };
  const ys = Array.from({ length: height }, (_, i) => i), xs = Array.from({ length: width }, (_, i) => i);
  pass(ys, xs, 1);
  pass(ys.reverse(), xs.reverse(), -1);
  for (let i = 0; i < inside.length; i++) if (!inside[i] && nearest[i] >= 0) for (let k = 0; k < 3; k++) data[i * 4 + k] = data[nearest[i] * 4 + k];
}
