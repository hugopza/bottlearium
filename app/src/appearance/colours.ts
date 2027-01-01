// Colours of the glass and the capsule, away from reflections and from the tint of the room's light.
import { clamp, hex, luma, quantile } from './image.ts';
import type { Rgb } from './image.ts';
import type { LabelBox, Strip } from './label.ts';
import type { Silhouette } from './silhouette.ts';

type Area = { from: number; to: number; half: number };
const unlike = (a: Rgb, b: Rgb) => Math.hypot(...a.map((value, k) => value - b[k]));
const median = (pixels: Rgb[]) => [0, 1, 2].map((k) => quantile(pixels.map((pixel) => pixel[k]), 0.5)) as Rgb;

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
  return median(kept);
}

/** A pale, nearly neutral surface may just be the room behind clear glass. */
export const distinct = (color: Rgb) => luma(...color) <= 76 || Math.max(...color) - Math.min(...color) >= Math.max(24, luma(...color) * 0.18);

/** Without a known label, trust colours that reach the shoulder and hold across the bottle. */
function bodyColour(strip: Strip, from: number, to: number, row: (v: number) => Rgb[]) {
  const rows = Array.from({ length: 28 }, (_, i) => {
    const v = from + (to - from) * (i + 0.5) / 28, pixels = row(v), color = median(pixels);
    // Through clear glass we may see the wall. Compare with the same height just outside both sides.
    const y = clamp(Math.round((v - strip.top) * strip.scale), 0, strip.height - 1);
    const wall = [0, strip.width - 1].some((x) => {
      const p = (y * strip.width + x) * 3;
      return unlike(color, [strip.data[p], strip.data[p + 1], strip.data[p + 2]]) < 32;
    });
    if (wall || !distinct(color) || unlike(median(pixels.slice(0, 6)), median(pixels.slice(7))) > 95) return;
    return { color, i };
  }).filter((row) => row !== undefined);
  // Undetected paper often takes up the whole middle. Prefer a colour seen again at the foot.
  let best: Rgb[] = [], most = 0;
  for (const { color, i } of rows) {
    if (i > 5) break;
    const same = rows.filter((other) => unlike(color, other.color) < 38 + 0.2 * luma(...color));
    const above = same.filter(({ i }) => i < 6).length, below = same.filter(({ i }) => i >= 23).length;
    const score = above + below + same.length / 6;
    if ((above >= 4 || (above >= 2 || same.length >= 12) && below >= 2) && score > most) {
      most = score;
      best = same.map(({ color }) => color);
    }
  }
  if (best.length) return median(best);
}

/** Gains that turn near-white paper white; the tint of the light shows on it. Coloured paper says nothing. */
export function lightGains(paper?: Rgb): Rgb {
  if (!paper) return [1, 1, 1];
  const light = luma(...paper), high = Math.max(...paper), low = Math.min(...paper);
  if (light < 110 || (high - low) / high > 0.2) return [1, 1, 1];
  return paper.map((value) => clamp(light / value, 0.8, 1.25) ** 0.8) as Rgb;
}

/** `capsuleFrom` comes in body radii along the axis. */
export function readColours(strip: Strip, { frame, widths, step, body, seen: { top, base } }: Silhouette, label?: LabelBox) {
  const gains = lightGains(label?.paper), result: { glass?: string; capsule?: string; capsuleFrom?: number } = {};
  const shade = (color: Rgb) => hex(color.map((value, k) => value * gains[k]) as Rgb);
  const wide = (v: number) => widths[clamp(Math.round((v - frame.top) / step), 0, widths.length - 1)];
  const row = (v: number) => {
    const y = clamp(Math.round((v - strip.top) * strip.scale), 0, strip.height - 1), w = Math.min(1, wide(v) * 0.75), out: Rgb[] = [];
    for (let i = 0; i < 13; i++) {
      const p = (y * strip.width + Math.round((strip.width >> 1) + (i / 6 - 1) * w * strip.scale)) * 3;
      out.push([strip.data[p], strip.data[p + 1], strip.data[p + 2]]);
    }
    return out;
  };
  let glass: Rgb | undefined;
  if (label) {
    const above = Math.min(label.top.v, label.top.v - label.top.sag) - 0.08, below = Math.max(label.bottom.v, label.bottom.v - label.bottom.sag) + 0.12;
    const areas = [{ from: Math.max(body[0] - 0.45, frame.top), to: above, half: 0.6 }, { from: below, to: Math.min(below + 1.2, frame.base - 0.45), half: 0.7 }];
    const seen = areas.filter(({ from, to }) => to - from > 0.15).map((area) => typical(strip, area, 0.55)).filter((color) => color !== undefined);
    // What the light goes through best is closest to the real colour; a hand or a shadow behind only darkens it.
    glass = seen.sort((a, b) => luma(...b) - luma(...a))[0];
  } else if (top && base && body[0] > frame.top + 0.35) glass = bodyColour(strip, body[0] - 0.18, frame.base - 0.25, row);
  if (glass) result.glass = shade(glass);

  const tall = frame.base - frame.top, first = frame.top + tall * 0.06, last = Math.min(frame.top + tall * 0.42, body[0] - 0.1);
  const edges: { edge: number; v: number }[] = [];
  for (let v = first; v < last; v += 0.015) {
    const a = row(v - 0.05), b = row(v + 0.05), c = row(v - 0.12), d = row(v + 0.12);
    const gaps = a.map((_, i) => Math.min(...[[a, b], [c, d], [a, d]].map(([p, q]) => Math.hypot(p[i][0] - q[i][0], p[i][1] - q[i][1], p[i][2] - q[i][2]))));
    const edge = quantile(gaps, 0.25);
    edges.push({ edge, v });
  }
  // Below the capsule there may be a paper band, the level of the drink or the shoulder: the first clear edge is the one.
  const most = Math.max(0, ...edges.map(({ edge }) => edge)), peak = (i: number) => edges.slice(Math.max(0, i - 6), i + 7).every(({ edge }) => edge <= edges[i].edge);
  const around = (from: number, to: number): Rgb => typical(strip, { from, to, half: 0.7 * wide((from + to) / 2) }) ?? [0, 0, 0];
  const clear = edges.filter(({ edge }, i) => edge >= 0.6 * most && peak(i));
  // Letters and patterns on a capsule have the same colour above and below.
  let at = clear.findIndex(({ edge, v }) => edge === most || unlike(around(v - 0.4, v - 0.06), around(v + 0.06, v + 0.4)) > 30);
  // An open bottle: first its glass mouth, and then what is left of the capsule.
  const mouth = clear[at], glassy = around(body[0] - 0.4, body[0]);
  if (top && mouth && mouth.v - frame.top < 0.75 && clear[at + 1] && unlike(around(frame.top + 0.12, mouth.v - 0.06), glassy) < 45 && unlike(around(mouth.v + 0.06, mouth.v + 0.4), glassy) > 45) at++;
  let best = clear[at] ?? { edge: 0, v: 0 };
  // A stopper much wider than the neck ends where it stops being wide. The cork and wire of a sparkling wine are longer than that, under the same foil.
  const near = Array.from(widths.slice(0, Math.round(1.1 / step))), cap = quantile(near, 0.97), end = near.reduce((last, width, i) => width > 0.94 * cap ? i : last, 0);
  const stop = frame.top + near.findIndex((width, i) => i > end && width < 0.9 * cap) * step, under = near.slice(end);
  if (top && end < near.length - 8 && stop - frame.top < 2 * cap && Math.min(...under) < 0.84 * cap) {
    const there = edges.filter(({ v }) => Math.abs(v - stop) < 0.15).sort((a, b) => b.edge - a.edge)[0];
    if (there?.edge >= 14) best = { edge: 30, v: stop };
  }
  if (best.edge < (top ? 14 : 30) || (!top && wide(best.v) > 0.7)) return result;
  const half = quantile(widths.slice(3, Math.max(4, Math.round((best.v - frame.top) / step) - 3)), 0.3) * 0.7;
  const capsule = typical(strip, { from: at > 0 && mouth !== clear[at] && best.edge === clear[at].edge ? mouth.v + 0.06 : frame.top + (top ? 0.15 : 0.05), to: best.v - (top ? 0.1 : 0.05), half });
  if (capsule) {
    result.capsule = shade(capsule);
    result.capsuleFrom = best.v;
  }
  return result;
}
