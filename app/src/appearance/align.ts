// Finds the label of the whole bottle again in a close photo, and takes its pixels from there.
import { clamp, luma, quantile, sample } from './image.ts';
import type { Pixels } from './image.ts';

/** Grey picture with quick bilinear reading. */
type Grey = { data: Float32Array; width: number; height: number };
/** Camera over a cylinder: photo position of the point at angle `a` and height `h` of the label. */
type Camera = number[];
type Match = { a: number; h: number; x: number; y: number };

function grey(source: Pixels, width: number): Grey {
  const k = source.width / width, height = Math.round(source.height / k), data = new Float32Array(width * height);
  const taps = clamp(Math.round(k), 1, 6), color = [0, 0, 0];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let sum = 0;
    for (let j = 0; j < taps; j++) for (let i = 0; i < taps; i++) {
      sample(source, (x + (i + 0.5) / taps) * k - 0.5, (y + (j + 0.5) / taps) * k - 0.5, color);
      sum += luma(color[0], color[1], color[2]);
    }
    data[y * width + x] = sum / taps / taps;
  }
  return { data, width, height };
}

function at({ data, width, height }: Grey, x: number, y: number) {
  if (x < 0 || y < 0 || x > width - 1.001 || y > height - 1.001) return NaN;
  const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, p = y0 * width + x0;
  return (data[p] * (1 - fx) + data[p + 1] * fx) * (1 - fy) + (data[p + width] * (1 - fx) + data[p + width + 1] * fx) * fy;
}

/** Letters and lines alone: what differs from its surroundings, within limits, so that neither light nor shade count. */
function ink({ data, width, height }: Grey, reach: number): Grey {
  const sums = new Float64Array((width + 1) * (height + 1)), w = width + 1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    sums[(y + 1) * w + x + 1] = data[y * width + x] + sums[y * w + x + 1] + sums[(y + 1) * w + x] - sums[y * w + x];
  }
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const x0 = Math.max(0, x - reach), x1 = Math.min(width, x + reach + 1), y0 = Math.max(0, y - reach), y1 = Math.min(height, y + reach + 1);
    const mean = (sums[y1 * w + x1] - sums[y0 * w + x1] - sums[y1 * w + x0] + sums[y0 * w + x0]) / (x1 - x0) / (y1 - y0);
    out[y * width + x] = clamp((data[y * width + x] - mean) * 100 / (mean + 20), -20, 20);
  }
  return { data: out, width, height };
}

/** How alike two pictures of a flat label are. */
export function sameLabel(a: Pixels, b: Pixels) {
  if (Math.abs(Math.log(a.width / a.height * b.height / b.width)) > 0.12) return false;
  const p = ink(grey(a, 64), 5), q = ink(grey(b, 64), 5);
  // A few pixels of play: the edges of both are not cut at the very same place.
  let best = 0;
  for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
    const one: number[] = [], other: number[] = [];
    for (let y = 4; y < p.height - 4; y++) for (let x = 4; x < p.width - 4; x++) {
      const value = at(q, x + dx, y * (q.height - 1) / (p.height - 1) + dy);
      if (value === value) { one.push(p.data[y * p.width + x]); other.push(value); }
    }
    best = Math.max(best, likeness(one, other));
  }
  return best > 0.45;
}

/** How alike two lists of brightness are, whatever the light: -1 to 1. */
function likeness(a: ArrayLike<number>, b: ArrayLike<number>) {
  const n = a.length;
  let ma = 0, mb = 0, ab = 0, aa = 0, bb = 0;
  for (let i = 0; i < n; i++) { ma += a[i] / n; mb += b[i] / n; }
  for (let i = 0; i < n; i++) { const p = a[i] - ma, q = b[i] - mb; ab += p * q; aa += p * p; bb += q * q; }
  return aa > n && bb > n ? ab / Math.sqrt(aa * bb) : 0;
}

function project(camera: Camera, a: number, h: number): [number, number] {
  const s = Math.sin(a), c = Math.cos(a) - 1, w = camera[8] * s + camera[9] * h + camera[10] * c + 1;
  return [(camera[0] * s + camera[1] * h + camera[2] * c + camera[3]) / w, (camera[4] * s + camera[5] * h + camera[6] * c + camera[7]) / w];
}

/** Camera that best explains the matches, not straying from the starting one without a reason. */
function fit(start: Camera, matches: Match[], size: number, freedom: number): Camera {
  let camera = start;
  for (let round = 0; round < 8; round++) {
    const n = 11, m = Array.from({ length: n }, () => new Float64Array(n + 1));
    const errors = matches.map(({ a, h, x, y }) => { const [px, py] = project(camera, a, h); return Math.hypot(px - x, py - y); });
    const spread = Math.max(0.002 * size, quantile(errors, 0.5));
    matches.forEach(({ a, h, x, y }, i) => {
      const s = Math.sin(a), c = Math.cos(a) - 1, w = 1 / (1 + (errors[i] / spread / 2) ** 2) ** 2;
      const depth = camera[8] * s + camera[9] * h + camera[10] * c + 1;
      for (const [row, value] of [[[s, h, c, 1, 0, 0, 0, 0, -x * s, -x * h, -x * c], x], [[0, 0, 0, 0, s, h, c, 1, -y * s, -y * h, -y * c], y]] as [number[], number][]) {
        for (let p = 0; p < n; p++) if (row[p]) {
          for (let q = 0; q < n; q++) m[p][q] += w * row[p] * row[q] / depth / depth;
          m[p][n] += w * row[p] * value / depth / depth;
        }
      }
    });
    const hold = matches.length * freedom;
    for (let p = 0; p < n; p++) {
      const weight = hold * (p >= 8 ? size * size : p === 2 || p === 6 ? 0.1 : 1e-6);
      m[p][p] += weight;
      m[p][n] += weight * start[p];
    }
    for (let i = 0; i < n; i++) for (let r = 0; r < n; r++) if (r !== i) {
      const f = m[r][i] / m[i][i];
      for (let j = i; j <= n; j++) m[r][j] -= f * m[i][j];
    }
    camera = m.map((row, i) => row[n] / row[i]);
  }
  return camera;
}

/** A label on a bottle seen by a camera: middle, size, tilt, how round it looks, turned sideways and getting closer. */
type Pose = { x: number; y: number; radius: number; turn: number; sag: number; yaw: number; cone: number };

function cameraOf({ x, y, radius, turn, sag, yaw, cone }: Pose): Camera {
  const c = Math.cos(turn) * radius, d = Math.sin(turn) * radius, cy = Math.cos(yaw), sy = Math.sin(yaw);
  // Across and down on the bottle, each as amounts of sine, height, cosine and nothing.
  const across = [cy, 0, sy, 0], down = [-sag * sy, 1, sag * cy, sag * (cy - 1)];
  const [px, py] = [across.map((value, i) => c * value - d * down[i]), across.map((value, i) => d * value + c * down[i])];
  px[3] += x; py[3] += y; px[1] += x * cone; py[1] += y * cone;
  return [...px, ...py, 0, cone, 0];
}

/** First guess: where in the photo and in which pose the label is, looking only at its broad pattern. It fills much of a close photo. */
function locate(label: Grey, photo: Grey, arc: number): { camera: Camera; score: number } | undefined {
  const tall = arc * label.height / label.width, count = 18 * 22;
  const sines = new Float32Array(count), cosines = new Float32Array(count), heights = new Float32Array(count);
  const wanted = new Float32Array(count), seen = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const across = (i % 18 + 0.5) / 18, down = ((i / 18 | 0) + 0.5) / 22, a = (across - 0.5) * arc;
    sines[i] = Math.sin(a); cosines[i] = Math.cos(a) - 1; heights[i] = (down - 0.5) * tall;
    wanted[i] = at(label, across * (label.width - 1.01), down * (label.height - 1.01));
  }
  const rough = wanted.filter((_, i) => i % 3 === 0), roughSeen = new Float32Array(rough.length);
  /** With `every` 3 it looks at a third of the points only. */
  const judge = (pose: Pose, every: 1 | 3 = 1) => {
    const m = cameraOf(pose), values = every === 3 ? roughSeen : seen;
    let out = 0;
    for (let i = 0; i < count; i += every) {
      const s = sines[i], c = cosines[i], h = heights[i], w = 1 + m[9] * h;
      const value = at(photo, (m[0] * s + m[1] * h + m[2] * c + m[3]) / w, (m[4] * s + m[5] * h + m[6] * c + m[7]) / w);
      if (value === value) values[i / every] = value;
      else { if (++out > count / every * 0.12) return -1; values[i / every] = 0; }
    }
    return likeness(every === 3 ? rough : wanted, values);
  };
  let tries: (Pose & { score: number })[] = [];
  for (let width = 0.35; width < 1.15; width *= 1.12) {
    const radius = width * photo.width / 2 / Math.sin(arc / 2), step = Math.max(1.5, radius * 0.055);
    for (const turn of [-0.09, 0, 0.09]) for (let y = photo.height * 0.2; y < photo.height * 0.8; y += step) for (let x = photo.width * 0.25; x < photo.width * 0.75; x += step) {
      const pose = { x, y, radius, turn, sag: 0.1, yaw: 0, cone: 0 }, score = judge(pose, 3);
      if (score > 0.15) tries.push({ ...pose, score });
    }
  }
  tries = tries.sort((a, b) => b.score - a.score).slice(0, 14);
  for (const item of tries) item.score = judge(item);
  for (const item of tries) {
    const steps = { x: item.radius, y: item.radius, radius: item.radius, turn: 1, sag: 4, yaw: 3, cone: 1 };
    for (let size = 0.05; size > 0.002; size /= 1.5) for (const key of Object.keys(steps) as (keyof Pose)[]) for (const sign of [-1, 1]) {
      const next = { ...item, [key]: item[key] + sign * size * steps[key] };
      if (Math.abs(next.yaw) > 0.5 || Math.abs(next.sag) > 0.6 || Math.abs(next.cone) > 0.15) continue;
      next.score = judge(next);
      if (next.score > item.score) { Object.assign(item, next); break; }
    }
  }
  const best = tries.sort((a, b) => b.score - a.score)[0];
  return best && { score: best.score, camera: cameraOf(best) };
}

/** Small pieces of the label, each looked for around the place where the camera expects it. */
function matchPieces(label: Grey, photo: Grey, camera: Camera, arc: number, reach: number) {
  const tall = arc * label.height / label.width, half = 7, side = 2 * half + 1, matches: Match[] = [];
  const angle = (x: number) => (x / (label.width - 1) - 0.5) * arc, high = (y: number) => (y / (label.height - 1) - 0.5) * tall;
  // The label as the camera sees it now, with some room around each piece.
  const width = label.width, height = label.height, seen = new Float32Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) seen[y * width + x] = at(photo, ...project(camera, angle(x), high(y)));
  const columns = Math.max(6, Math.round(width / 18)), lines = Math.max(6, Math.round(height / 18));
  const piece = new Float32Array(side * side), other = new Float32Array(side * side);
  let total = 0;
  for (let j = 0; j < lines; j++) for (let i = 0; i < columns; i++) {
    const cx = Math.round(half + reach + (width - 1 - 2 * (half + reach)) * i / (columns - 1)), cy = Math.round(half + reach + (height - 1 - 2 * (half + reach)) * j / (lines - 1));
    let low = 255, high8 = 0;
    for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
      const value = piece[y * side + x] = label.data[(cy + y - half) * width + cx + x - half];
      low = Math.min(low, value); high8 = Math.max(high8, value);
    }
    if (high8 - low < 30) continue;
    total++;
    let best = 0.55, bx = 0, by = 0, found = false;
    for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++) {
      let whole = true;
      for (let y = 0; y < side && whole; y++) for (let x = 0; x < side; x++) {
        const value = seen[(cy + dy + y - half) * width + cx + dx + x - half];
        if (value !== value) { whole = false; break; }
        other[y * side + x] = value;
      }
      if (!whole) continue;
      const score = likeness(piece, other);
      if (score > best) { best = score; bx = dx; by = dy; found = true; }
    }
    if (!found) continue;
    const [x, y] = project(camera, angle(cx + bx), high(cy + by));
    matches.push({ a: angle(cx), h: high(cy), x, y });
  }
  return { matches, total };
}

/** Where the middle of the label is in the photo of the whole bottle. */
export function place(label: Pixels, arc: number, photo: Pixels): [number, number] | undefined {
  const found = locate(ink(grey(label, 60), 5), ink(grey(photo, 150), 7), arc), k = photo.width / 150;
  if (found && found.score > 0.65) return [found.camera[3] * k, found.camera[7] * k];
}

/**
 * The same label as `label`, unrolled over `arc` radians, with the detail of the close photo. Nothing when the photo
 * does not clearly show that label whole.
 */
export function sharpen(label: Pixels, arc: number, photo: Pixels, maximum = 700): Pixels | undefined {
  const start = locate(ink(grey(label, 60), 5), ink(grey(photo, 150), 7), arc);
  if (!start || start.score < 0.3) return;
  let { camera } = start, from = 150;
  const scaled = (value: Camera, k: number) => value.map((item, i) => i < 8 ? item * k : item);
  // From the broad pattern to the fine one, freeing the camera little by little.
  for (const [labelWidth, photoWidth, freedom] of [[70, 220, 3e-2], [70, 220, 1e-2], [110, 340, 3e-3], [110, 340, 1e-3], [160, 500, 1e-4], [260, 900, 1e-5], [260, 900, 1e-6]]) {
    const small = grey(label, Math.min(labelWidth, label.width)), large = grey(photo, Math.min(photoWidth, photo.width));
    camera = scaled(camera, large.width / from);
    from = large.width;
    const { matches, total } = matchPieces(small, large, camera, arc, labelWidth < 200 ? 6 : 3);
    if (matches.length < 9 || matches.length < total * (labelWidth < 150 ? 0.2 : 0.4)) return;
    camera = fit(camera, matches, large.width, freedom);
  }
  camera = scaled(camera, photo.width / from);

  const tall = arc * label.height / label.width;
  const [lx, ly] = project(camera, -arc / 2, 0), [rx, ry] = project(camera, arc / 2, 0);
  const width = Math.round(clamp(Math.hypot(rx - lx, ry - ly) * arc / 2 / Math.sin(arc / 2), Math.min(label.width, maximum), maximum));
  const height = Math.round(width * tall / arc), out = new Uint8ClampedArray(width * height * 4), color = [0, 0, 0];
  const taps = clamp(Math.round(Math.hypot(rx - lx, ry - ly) / width), 1, 5);
  let outside = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const sum = [0, 0, 0], p = (y * width + x) * 4;
    for (let j = 0; j < taps; j++) for (let i = 0; i < taps; i++) {
      const [px, py] = project(camera, ((x + (i + 0.5) / taps) / width - 0.5) * arc, ((y + (j + 0.5) / taps) / height - 0.5) * tall);
      if (!(px >= 0 && py >= 0 && px <= photo.width - 1 && py <= photo.height - 1)) outside++;
      sample(photo, px, py, color);
      for (let k = 0; k < 3; k++) sum[k] += color[k];
    }
    for (let k = 0; k < 3; k++) out[p + k] = sum[k] / taps / taps;
    out[p + 3] = 255;
  }
  if (outside > width * height * taps * taps * 0.004) return;
  const result = { data: out, width, height };
  // The last word: both pictures of the label, side by side.
  return sameLabel(label, result) ? result : undefined;
}
