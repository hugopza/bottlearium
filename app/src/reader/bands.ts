// Where the text is, and how to cut it out straight. Raw arrays only: it runs in the worker and in the tests alike.
import type { Pixels } from '../appearance/image.ts';

/**
 * A line of text. The label goes round the bottle, so its lines are arcs: around the centre, along the direction `angle`,
 * the middle of the letters is at `bend * u² + slope * u`.
 */
export type Band = { cx: number; cy: number; w: number; h: number; angle: number; bend: number; slope: number };

const MOST = 80;

/** Weighted least squares of v = a u² + b u + c. */
function parabola(us: number[], vs: number[], ws: number[]): [number, number, number] {
  const m = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
  const span = Math.max(1, ...us.map(Math.abs));
  us.forEach((u, i) => {
    const t = u / span, powers = [t * t, t, 1];
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) m[r][c] += ws[i] * powers[r] * powers[c];
      m[r][3] += ws[i] * powers[r] * vs[i];
    }
  });
  for (let k = 0; k < 3; k++) {
    const best = [k, k + 1, k + 2].filter((r) => r < 3).sort((a, b) => Math.abs(m[b][k]) - Math.abs(m[a][k]))[0];
    [m[k], m[best]] = [m[best], m[k]];
    if (Math.abs(m[k][k]) < 1e-9) return [0, 0, vs.reduce((sum, v) => sum + v, 0) / vs.length];
    for (let r = 0; r < 3; r++) if (r !== k) {
      const f = m[r][k] / m[k][k];
      for (let c = k; c < 4; c++) m[r][c] -= f * m[k][c];
    }
  }
  return [m[0][3] / m[0][0] / span ** 2, m[1][3] / m[1][1] / span, m[2][3] / m[2][2]];
}

/** Connected blobs of the detector's probability map, the biggest first, in the units of the photo. */
export function bands(prob: Float32Array, width: number, height: number, scale: number): Band[] {
  const seen = new Uint8Array(width * height);
  const found: Band[] = [];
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
    const along = (p: number) => (p % width - mx) * cos + ((p / width | 0) - my) * sin;
    const across = (p: number) => ((p / width | 0) - my) * cos - (p % width - mx) * sin;
    let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
    for (const p of blob) {
      const u = along(p), v = across(p);
      u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
    }
    const w = u1 - u0 + 1;
    let h = v1 - v0 + 1, bend = 0, slope = 0, level = (v0 + v1) / 2;
    const count = new Float32Array(Math.ceil(w) + 1), sum = new Float32Array(count.length);
    for (const p of blob) { const at = Math.floor(along(p) - u0); count[at]++; sum[at] += across(p); }
    const filled = [...count.keys()].filter((at) => count[at]);
    const usual = filled.map((at) => count[at]).sort((x, y) => x - y)[filled.length >> 1];
    if (w > 2.2 * usual && filled.length > 8) {
      [bend, slope, level] = parabola(filled.map((at) => at + u0 + 0.5), filled.map((at) => sum[at] / count[at]), filled.map((at) => count[at]));
      const rest = Float32Array.from(blob, (p) => { const u = along(p); return across(p) - (bend * u * u + slope * u + level); }).sort();
      const low = rest[Math.floor(0.02 * (rest.length - 1))], high = rest[Math.ceil(0.98 * (rest.length - 1))];
      h = Math.max(1, high - low + 1);
      level += (low + high) / 2;
    }
    // The detector marks the heart of the letters: grow it to the whole of them, and a little more at both ends.
    const grow = w * h * 1.5 / (2 * (w + h)), um = (u0 + u1) / 2, vm = bend * um * um + slope * um + level, tall = h + 2 * grow;
    found.push({
      cx: (mx + um * cos - vm * sin) / scale, cy: (my + um * sin + vm * cos) / scale,
      w: (w + 2 * grow + 0.3 * tall) / scale, h: tall / scale, angle, bend: bend * scale, slope: 2 * bend * um + slope,
    });
  }
  return found.sort((x, y) => y.w * y.h - x.w * x.h).slice(0, MOST);
}

/** Half the size, averaged: letters bigger than the reader wants would lose their thin strokes. */
export function halve({ data, width, height }: Pixels): Pixels {
  const w = Math.max(1, width >> 1), h = Math.max(1, height >> 1), out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = (2 * y * width + 2 * x) * 4, right = width > 1 ? 4 : 0, below = height > 1 ? width * 4 : 0, q = (y * w + x) * 4;
    for (let k = 0; k < 4; k++) out[q + k] = (data[p + k] + data[p + right + k] + data[p + below + k] + data[p + below + right + k] + 2) >> 2;
  }
  return { data: out, width: w, height: h };
}

/** The line laid flat: `high` pixels tall, as wide as it needs. `sizes[i]` is the photo at 1/2^i. */
export function strip(sizes: Pixels[], band: Band, { high = 48, widest = 1600, stretch = 1 } = {}): Pixels {
  const zoom = high / band.h, width = Math.max(1, Math.min(widest, Math.ceil(band.w * zoom * stretch)));
  let step = 0;
  while (step < sizes.length - 1 && 1 / zoom / 2 ** step > 1.5) step++;
  const { data, width: W, height: H } = sizes[step], f = 2 ** step, out = new Uint8ClampedArray(width * high * 4);
  const cos = Math.cos(band.angle), sin = Math.sin(band.angle);
  for (let i = 0; i < width; i++) {
    const du = (i + 0.5 - width / 2) * band.w / width, middle = band.bend * du * du + band.slope * du, tilt = 2 * band.bend * du + band.slope, n = Math.hypot(1, tilt);
    for (let j = 0; j < high; j++) {
      const dv = (j + 0.5 - high / 2) / zoom, u = du - dv * tilt / n, v = middle + dv / n;
      const x = Math.min(W - 1.001, Math.max(0, (band.cx + u * cos - v * sin) / f - 0.5)), y = Math.min(H - 1.001, Math.max(0, (band.cy + u * sin + v * cos) / f - 0.5));
      const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, p = (y0 * W + x0) * 4, q = p + W * 4, at = (j * width + i) * 4;
      for (let k = 0; k < 3; k++) out[at + k] = (data[p + k] * (1 - fx) + data[p + 4 + k] * fx) * (1 - fy) + (data[q + k] * (1 - fx) + data[q + 4 + k] * fx) * fy;
      out[at + 3] = 255;
    }
  }
  return { data: out, width, height: high };
}
