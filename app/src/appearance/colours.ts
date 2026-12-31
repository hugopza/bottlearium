// Colours of the glass and the capsule, away from reflections and from the tint of the room's light.
import { clamp, hex, luma, quantile } from './image.ts';
import type { Rgb } from './image.ts';
import type { LabelBox, Strip } from './label.ts';
import type { Silhouette } from './silhouette.ts';

type Area = { from: number; to: number; half: number };

function typical(strip: Strip, { from, to, half }: Area, q = 0.5): Rgb | undefined {
  const pixels: Rgb[] = [], middle = strip.width >> 1;
  const last = Math.min(strip.height, (to - strip.top) * strip.scale);
  for (let y = Math.max(0, Math.round((from - strip.top) * strip.scale)); y < last; y += 2) {
    for (let x = Math.round(middle - half * strip.scale); x <= middle + half * strip.scale; x += 2) {
      const p = (y * strip.width + x) * 3;
      pixels.push([strip.data[p], strip.data[p + 1], strip.data[p + 2]]);
    }
  }
  if (pixels.length < 60) return;
  // The middle of the brightness range leaves out reflections and deep shadows.
  const lights = pixels.map((pixel) => luma(...pixel)), low = quantile(lights, q - 0.15), high = quantile(lights, q + 0.15);
  const kept = pixels.filter((_, i) => lights[i] >= low && lights[i] <= high);
  return [0, 1, 2].map((k) => quantile(kept.map((pixel) => pixel[k]), 0.5)) as Rgb;
}

/** Gains that turn near-white paper white; the tint of the light shows on it. Coloured paper says nothing. */
export function lightGains(paper?: Rgb): Rgb {
  if (!paper) return [1, 1, 1];
  const light = luma(...paper), high = Math.max(...paper), low = Math.min(...paper);
  if (light < 110 || (high - low) / high > 0.2) return [1, 1, 1];
  return paper.map((value) => clamp(light / value, 0.8, 1.25) ** 0.8) as Rgb;
}

/** `capsuleFrom` comes in body radii along the axis. */
export function readColours(strip: Strip, { frame, widths, step, body, seen: { top } }: Silhouette, label?: LabelBox) {
  const gains = lightGains(label?.paper), result: { glass?: string; capsule?: string; capsuleFrom?: number } = {};
  const shade = (color: Rgb) => hex(color.map((value, k) => value * gains[k]) as Rgb);
  const areas: Area[] = [];
  if (label) {
    const above = Math.min(label.top.v, label.top.v - label.top.sag) - 0.08, below = Math.max(label.bottom.v, label.bottom.v - label.bottom.sag) + 0.12;
    areas.push({ from: Math.max(body[0] - 0.45, frame.top), to: above, half: 0.6 }, { from: below, to: Math.min(below + 1.2, frame.base - 0.45), half: 0.7 });
  }
  const seen = areas.filter(({ from, to }) => to - from > 0.15).map((area) => typical(strip, area, 0.55)).filter((color) => color !== undefined);
  // What the light goes through best is closest to the real colour; a hand or a shadow behind only darkens it.
  const glass = seen.sort((a, b) => luma(...b) - luma(...a))[0];
  if (glass) result.glass = shade(glass);

  const tall = frame.base - frame.top, first = frame.top + tall * 0.06, last = Math.min(frame.top + tall * 0.42, body[0] - 0.1);
  let best = { edge: 0, v: 0 };
  const wide = (v: number) => widths[clamp(Math.round((v - frame.top) / step), 0, widths.length - 1)];
  const row = (v: number) => {
    const y = clamp(Math.round((v - strip.top) * strip.scale), 0, strip.height - 1), w = wide(v) * 0.75, out: Rgb[] = [];
    for (let i = 0; i < 13; i++) {
      const p = (y * strip.width + Math.round((strip.width >> 1) + (i / 6 - 1) * w * strip.scale)) * 3;
      out.push([strip.data[p], strip.data[p + 1], strip.data[p + 2]]);
    }
    return out;
  };
  for (let v = first; v < last; v += 0.015) {
    const a = row(v - 0.05), b = row(v + 0.05), c = row(v - 0.12), d = row(v + 0.12);
    const gaps = a.map((_, i) => Math.min(...[[a, b], [c, d], [a, d]].map(([p, q]) => Math.hypot(p[i][0] - q[i][0], p[i][1] - q[i][1], p[i][2] - q[i][2]))));
    const edge = quantile(gaps, 0.25);
    if (edge > best.edge) best = { edge, v };
  }
  if (best.edge < (top ? 14 : 30) || (!top && wide(best.v) > 0.7)) return result;
  const half = quantile(widths.slice(3, Math.max(4, Math.round((best.v - frame.top) / step) - 3)), 0.3) * 0.7;
  const capsule = typical(strip, { from: frame.top + (top ? 0.15 : 0.05), to: best.v - (top ? 0.1 : 0.05), half });
  if (capsule) {
    result.capsule = shade(capsule);
    result.capsuleFrom = best.v;
  }
  return result;
}
