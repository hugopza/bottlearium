// What a bottle of sparkling wine has on top, told by its outline alone. Used when reading the photo and when drawing.

/** `cork`: under foil and wire. `open`: the glass mouth. `plain`: a smooth capsule or a crown cap. */
export type Top = 'cork' | 'open' | 'plain';

/** `outline`: [depth from the top, radius], from the top down, in any unit. `body` is the largest radius, in the same one. */
export function topOf(outline: readonly (readonly [number, number])[], body: number): Top {
  const at = (depth: number) => {
    const i = outline.findIndex(([d]) => d >= depth);
    if (i <= 0) return outline[i < 0 ? outline.length - 1 : 0][1];
    const [[a, r], [b, s]] = [outline[i - 1], outline[i]];
    return r + (s - r) * (depth - a) / Math.max(1e-9, b - a);
  };
  const between = (from: number, to: number) => Array.from({ length: 31 }, (_, i) => at(from + (to - from) * i / 30));
  // Every mouth of this kind is 29 mm wide, in small bottles and large ones, so the neck is the ruler.
  const neck = Math.min(...between(0.9 * body, 1.7 * body));
  const lip = between(0.5 * neck, 1.5 * neck), edge = Math.max(...lip), under = Math.min(...between((0.5 + lip.indexOf(edge) / 30) * neck, 1.9 * neck));
  // The head of the cork, as wide as the neck or more, and below it the wire over the ring of the glass.
  const ring = Math.max(...between(1.6 * neck, 3.1 * neck)), head = Math.min(...between(0.7 * neck, 1.6 * neck));
  if (edge > 1.05 * neck && under < 0.91 * edge && ring < 0.99 * edge) return 'open';
  return ring > 1.07 * neck && ring < 1.5 * neck && head > 0.9 * neck ? 'cork' : 'plain';
}
