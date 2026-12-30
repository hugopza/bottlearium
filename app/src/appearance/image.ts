// Small helpers over raw RGBA pixels. Everything here runs in the worker and in the tests alike.
export type Pixels = { data: Uint8ClampedArray; width: number; height: number };
export type Rgb = [number, number, number];

export const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

export function quantile(values: ArrayLike<number>, q: number) {
  if (!values.length) return NaN;
  const sorted = Float64Array.from(values).sort();
  return sorted[Math.round(q * (sorted.length - 1))];
}

export function sample({ data, width, height }: Pixels, x: number, y: number, out: number[] | Float32Array, at = 0) {
  x = clamp(x, 0, width - 1.001);
  y = clamp(y, 0, height - 1.001);
  const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, p = (y0 * width + x0) * 4, q = p + width * 4;
  for (let k = 0; k < 3; k++) {
    out[at + k] = (data[p + k] * (1 - fx) + data[p + 4 + k] * fx) * (1 - fy) + (data[q + k] * (1 - fx) + data[q + 4 + k] * fx) * fy;
  }
}

export const luma = (r: number, g: number, b: number) => 0.3 * r + 0.59 * g + 0.11 * b;

export const hex = (color: Rgb) => '#' + color.map((value) => clamp(Math.round(value), 0, 255).toString(16).padStart(2, '0')).join('');

/** Straight line through points that ignores outliers: returns [value at 0, slope]. */
export function robustLine(xs: number[], ys: number[], tolerance: number): [number, number] {
  // Start from the pair of points whose line has the most others on it.
  const pick = (n: number) => Array.from({ length: Math.min(n, xs.length) }, (_, i) => Math.floor(i * xs.length / Math.min(n, xs.length)));
  const ends = pick(30), judges = pick(150);
  let a = quantile(ys, 0.5), b = 0, most = -1;
  for (const i of ends) for (const j of ends) {
    if (j - i < xs.length / 5) continue;
    const slope = (ys[j] - ys[i]) / (xs[j] - xs[i]), start = ys[i] - slope * xs[i];
    let near = 0;
    for (const k of judges) near += Math.max(0, 1 - Math.abs(ys[k] - start - slope * xs[k]) / tolerance);
    if (near > most) { most = near; a = start; b = slope; }
  }
  for (let round = 0; round < 12; round++) {
    const weights = xs.map((x, i) => 1 / (1 + ((ys[i] - a - b * x) / tolerance) ** 2) ** 2);
    let w = 0, mx = 0, my = 0, xx = 0, xy = 0;
    for (let i = 0; i < xs.length; i++) { w += weights[i]; mx += weights[i] * xs[i]; my += weights[i] * ys[i]; }
    mx /= w; my /= w;
    for (let i = 0; i < xs.length; i++) { xx += weights[i] * (xs[i] - mx) ** 2; xy += weights[i] * (xs[i] - mx) * (ys[i] - my); }
    b = xx ? xy / xx : 0;
    a = my - b * mx;
  }
  return [a, b];
}
