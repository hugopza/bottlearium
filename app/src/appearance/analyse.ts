// Everything the drawing needs, from the pixels of the photos.
import type { Appearance } from '../model.ts';
import { place, sameLabel, sharpen } from './align.ts';
import { readColours } from './colours.ts';
import { clamp, luma, quantile } from './image.ts';
import type { Pixels } from './image.ts';
import { cutsDrawing, evenLight, findLabel, heightAt, isPrinted, isWritten, straighten, tooDark, settleBox, trim, unroll, wholeSides } from './label.ts';
import type { Curve, LabelBox, Strip } from './label.ts';
import { findBend, findPaper, findPrint, glassAround } from './paper.ts';
import { coverOutside, coversSides, cutOutlines, findShape, onLabel, withoutGlass } from './shape.ts';
import type { Outlines } from './shape.ts';
import { findSecond, heightByShoulder, joined } from './second.ts';
import type { Piece } from './second.ts';
import { findSilhouette, outline, toBottle, toPhoto } from './silhouette.ts';
import type { Mask, Silhouette } from './silhouette.ts';

export type Analysis = Omit<Appearance, 'label'> & { label?: Omit<NonNullable<Appearance['label']>, 'id' | 'blob'>; image?: Pixels };

const TALLEST = 14; // Height in body radii that no bottle reaches.
const USUAL = { tall: 8.2, top: 0.62 }; // A wine bottle: height in body radii, and where its label ends.

type Found = { box: LabelBox & { oval?: boolean }; image: Pixels; arc: number; outlines?: Outlines };

function labelOf(photo: Pixels, silhouette: Silhouette, strip = straighten(photo, silhouette), shapes = true): Found | undefined {
  const found = findLabel(strip, silhouette), box = found && withoutGlass(strip, silhouette, found);
  // With only glass between its edges, it was not a label. Paper as dark as glass has to show that it reaches the sides.
  if (found) return box && (luma(...box.paper) > 70 || coversSides(strip, silhouette, box)) ? { box, ...unroll(photo, silhouette, box) } : undefined;
  return shapes ? shapeOf(photo, silhouette, strip, false) : undefined;
}

/** A label that is oval, arched or cut to a shape. */
function shapeOf(photo: Pixels, silhouette: Silhouette, strip: Strip, close: boolean): Found | undefined {
  const { frame } = silhouette, middle = toBottle(frame, photo.width / 2, photo.height / 2);
  // Seen from this near, a level line hangs more the further it is from the middle of the photo.
  const box = findShape(strip, silhouette, (v) => Math.max(-0.35, Math.min(0.42, 0.11 * (v - middle))), close);
  const seen = box && unroll(photo, silhouette, box);
  if (!seen || !isPrinted(seen.image)) return;
  const { outlines, oval } = onLabel(box);
  return { box: { ...box, oval }, ...seen, outlines };
}

/** Whether light paper reaches both sides, and no letters are cut. */
const whole = ({ image }: Found) => { const label = trim(image); return wholeSides(label) && !cutsDrawing(label); };

/** Where the label is in its own photo, and whether it is most of what is seen there. */
function inGuide(photo: Pixels, { frame }: Silhouette, { top, bottom, left, right }: LabelBox) {
  const from = toPhoto(frame, 0, top.v)[1] / photo.height, to = toPhoto(frame, 0, bottom.v)[1] / photo.height;
  return { middle: (from + to) / 2, fills: to - from > 0.5 || (right.u - left.u) * frame.radius / photo.width > 0.5 };
}

/** The bottle goes on past both ends of the photo, whatever the mask says. */
function past(photo: Pixels, silhouette: Silhouette): Silhouette | undefined {
  const { frame } = silhouette, end = (y: number) => toBottle(frame, frame.x + (y - frame.y) * frame.dx / frame.dy, y);
  const top = Math.min(frame.top, end(0)), base = Math.max(frame.base, end(photo.height - 1));
  // No bottle is this slender: its sides were not seen, and it would take minutes to look all along it.
  if (base - top < TALLEST) return { ...silhouette, frame: { ...frame, top, base }, body: [Math.min(silhouette.body[0], frame.top + 0.15), base] };
}

/** The label in its own photo, taken with it inside the guide of the camera. */
function closeLabel(photo: Pixels, silhouette?: Silhouette, accepts: (found: Found) => boolean = () => true): Found | undefined {
  const longer = silhouette && past(photo, silhouette);
  if (!longer) return;
  const { frame } = silhouette, { top, base } = longer.frame;
  const strip = straighten(photo, longer);
  // With the shoulder in the photo, an oval label can be seen as in the photo of the whole bottle.
  const shoulder = silhouette.body[0] > frame.top + 0.4, strict = [labelOf(photo, silhouette, undefined, shoulder), labelOf(photo, longer, strip, false)];
  // From end to end of the photo it would be all bottle.
  const fits = ({ box }: Found) => box.bottom.v - box.top.v < 0.92 * (base - top);
  for (const found of strict) if (found && (found.outlines ? found.box.oval : whole(found) && fits(found)) && accepts(found)) return found;
  // It is known to be there: less is asked of its edges, but it has to fill the guide.
  const box = findLabel(strip, longer, true);
  if (!box) {
    const found = shapeOf(photo, longer, strip, true);
    return found && accepts(found) ? found : undefined;
  }
  const { middle, fills } = inGuide(photo, longer, box);
  if (Math.abs(middle - 0.5) < 0.15 && fills) {
    const found = { box, ...unroll(photo, longer, box) };
    if (whole(found) && fits(found) && coversSides(strip, longer, box) && accepts(found)) return found;
  }
}

/** Where an edge meets the sides of the bottle, level with the axis. */
const level = ({ v, sag }: Curve) => v - sag;
/** Seen from the front, with the label turned to the middle. */
const front = (arc: number) => +Math.sin(Math.min(Math.PI, arc) / 2).toFixed(4);

/** Print without paper edges. On a curved body the same angle spans a different width in each row. */
function onBody(photo: Pixels, silhouette: Silhouette, strip: Strip, scale: (v: number) => number) {
  const { frame, widths, step, body } = silhouette;
  const radius = (v: number) => clamp(widths[clamp(Math.round((v - frame.top) / step), 0, widths.length - 1)], 0, 1.1);
  let from = body[0], to = body[1];
  while (from > frame.top + step && radius(from - step) > 0.8) from -= step;
  while (to < frame.base - step && radius(to + step) > 0.8) to += step;
  const middle = toBottle(frame, photo.width / 2, photo.height / 2);
  const box = findPrint(strip, [from, Math.min(to, frame.base - 0.24)], v => ({ v, sag: 0.04 * (v - middle), slope: 0 }), radius);
  if (!box) return;
  const top = scale(level(box.top)), bottom = scale(level(box.bottom));
  if (bottom < 0 || top > 0.85 || top - bottom <= 0.03) return;
  const { image, arc } = unroll(photo, silhouette, box, 700, radius);
  if (isWritten(image) && !tooDark(image, 80)) return { image, label: { bottom, top, width: front(arc) } };
}

/**
 * `whole` shows the bottle and `close` its label; either may be missing. Shape, colours and the place of the label come
 * from the first, and the pixels of the label from the second whenever it clearly shows the same one.
 */
export async function analyse({ whole: far, close }: { whole?: Pixels; close?: Pixels }, findBottle: (photo: Pixels) => Promise<Mask>): Promise<Analysis> {
  const result: Analysis = {}, silhouette = far && findSilhouette(far, await findBottle(far));
  let sharp: Pixels | undefined, outlines: Outlines | undefined, oval: boolean | undefined, scale: ((v: number) => number) | undefined, strip: Strip | undefined;
  if (far && silhouette) {
    strip = straighten(far, silhouette);
    const found = labelOf(far, silhouette, strip), box: LabelBox | undefined = found?.box;
    const { frame, seen } = silhouette;
    // Seen a little from above, the front of the base hangs below its centre. One value for all: measuring it adds more error.
    const hang = 0.1, length = frame.base - hang - frame.top;
    // With one end out of the photo, the usual proportions of a bottle place the rest.
    const tall = seen.top && seen.base ? length : Math.max(length, USUAL.tall), base = seen.base || !seen.top ? frame.base - hang : frame.top + tall;
    // Too little of the bottle makes both its size and its label a guess.
    const placed = (seen.top && seen.base) || length > 6.4;
    scale = (v) => +((base - v) / tall).toFixed(4);
    const { capsuleFrom, ...colours } = readColours(strip, silhouette, box);
    Object.assign(result, colours);
    if (capsuleFrom !== undefined && seen.top) result.capsuleFrom = scale(capsuleFrom);
    const profile = outline(silhouette, hang);
    if (profile) result.profile = profile;
    // A label that reaches the mouth of the bottle is not only a label.
    if (found && placed && scale(level(found.box.top)) < 0.95) {
      sharp = close && sharpen(found.image, found.arc, close);
      result.image = sharp ?? found.image;
      ({ outlines, box: { oval } } = found);
      result.label = { bottom: scale(level(found.box.bottom)), top: scale(level(found.box.top)), width: front(found.arc) };
    } else if (!placed) scale = undefined;
  }
  const near = close && (!sharp || !result.capsule) ? findSilhouette(close, await findBottle(close)) : undefined;
  if (close && !sharp) {
    const found = closeLabel(close, near);
    if (found && result.image) {
      if (sameLabel(result.image, found.image)) { result.image = found.image; ({ outlines, box: { oval } } = found); }
    } else if (found) {
      const tall = found.arc * found.image.height / found.image.width;
      const middle = far && silhouette && scale && place(found.image, found.arc, far);
      // Without a photo to tell, the label goes where most do.
      const top = middle && scale ? scale(toBottle(silhouette!.frame, ...middle) - tall / 2) : USUAL.top;
      const bottom = middle && scale ? scale(toBottle(silhouette!.frame, ...middle) + tall / 2) : +Math.max(0.05, USUAL.top - tall / USUAL.tall).toFixed(4);
      if (bottom > 0 && top < 0.9) {
        result.image = found.image;
        ({ outlines, box: { oval } } = found);
        result.label = { bottom, top, width: front(found.arc) };
      }
    }
  }
  // The neck may show better from near.
  const capsule = !result.capsule && close && near && readColours(straighten(close, near), near).capsule;
  if (capsule) result.capsule = capsule;
  if (result.image) {
    const done = finish(result.image, outlines, oval);
    // Sure edges can be those of a plain band. Keep even sparse print here.
    if (!done || !isPrinted(done.image, 0.0005)) { delete result.image; delete result.label; }
    else {
      result.image = done.image;
      if (done.outline && result.label) result.label.outline = done.outline;
    }
  }
  if (!result.image && close) {
    const known = near && past(close, near), longer = known ?? supposed(close);
    const [piece] = finished(inView(close, longer, straighten(close, longer), known ? near!.frame.base : longer.frame.base));
    if (piece) {
      const { image, arc, near: factor } = joined([piece]), tall = arc * factor * image.height / image.width;
      const middle = far && silhouette && scale && place(image, arc, far);
      const height = result.profile ? Math.max(...result.profile.map(([, r]) => r)) : 1 / USUAL.tall;
      const share = Math.min(USUAL.top - 0.05, tall * height);
      const top = middle && scale ? clamp(scale(toBottle(silhouette!.frame, ...middle)) + share / 2, share + 0.03, 0.85) : USUAL.top;
      result.image = image;
      result.label = { bottom: +(top - share).toFixed(4), top: +top.toFixed(4), width: front(arc * factor) };
    }
  }
  if (!result.image && far && silhouette && strip && scale) Object.assign(result, onBody(far, silhouette, strip, scale));
  return result;
}

/** Without glass at the borders and with even light. Nothing when it is too dark to be seen. */
function finish(image: Pixels, outlines?: Outlines, oval?: boolean): { image: Pixels; outline?: Outlines; /** What was cut off, in pixels. */ left: number; top: number } | undefined {
  if (outlines) coverOutside(image, outlines);
  // An oval was measured: nothing of the glass is left in it.
  const cut = oval ? trim(image, 0) : outlines ? trim(image, 0.12, 0.08, true) : trim(image);
  const outline = outlines && cutOutlines(outlines, image, cut), label = { data: cut.data, width: cut.width, height: cut.height };
  evenLight(label);
  return tooDark(label) ? undefined : { image: label, outline, left: cut.left, top: cut.top };
}

/** Labels behind are full of boxes, such as that of the bar code. With more print right above or below, it is one of them and not the label. */
function isPanel(photo: Pixels, silhouette: Silhouette, box: LabelBox) {
  const { frame } = silhouette, first = toBottle(frame, frame.x, 0), last = toBottle(frame, frame.x, photo.height - 1);
  const moved = (curve: Curve, by: number): Curve => ({ ...curve, v: Math.max(first, Math.min(last, curve.v + by)) });
  return [{ top: moved(box.top, -0.75), bottom: moved(box.top, -0.16) }, { top: moved(box.bottom, 0.16), bottom: moved(box.bottom, 0.75) }].some((ends) =>
    ends.bottom.v - ends.top.v > 0.08 && isWritten(unroll(photo, silhouette, { ...box, ...ends }, 300).image));
}

type Seen = { box: Found['box']; image: Pixels; arc: number; outlines?: Outlines; /** As it is in the photo: paper, or print right on the glass. */ inView?: 'paper' | 'print' };

/** Clean, the main one first; those too dark to be seen are left out. */
const finished = (labels: Seen[]): Piece[] => labels.flatMap((label) => {
  const done = label.inView ? asSeen(label.image, label.inView) : finish(label.image, label.outlines, label.box.oval);
  if (!done) return [];
  // Paper seen in little light gets some more. What is dark by itself, such as print on glass, stays dark.
  const { data } = done.image, lights = Array.from({ length: 2000 }, (_, i) => { const p = Math.floor(i / 2000 * data.length / 4) * 4; return luma(data[p], data[p + 1], data[p + 2]); });
  const light = quantile(lights, 0.8), gain = label.inView === 'print' || light < 50 ? 1 : Math.min(1.5, 190 / light);
  if (gain > 1) for (let p = 0; p < data.length; p++) if (p % 4 < 3) data[p] *= gain;
  return [{ ...label, done }];
});

/** Its edges are not as sure as others: only what is clearly glass goes. */
function asSeen(image: Pixels, kind: 'paper' | 'print'): Piece['done'] | undefined {
  if (kind === 'print') return tooDark(image, 80) ? undefined : { image, left: 0, top: 0 };
  const { left, right, top, bottom } = glassAround(image), width = image.width - left - right, height = image.height - top - bottom;
  const label: Pixels = { data: new Uint8ClampedArray(width * height * 4), width, height };
  for (let y = 0; y < height; y++) { const from = ((y + top) * image.width + left) * 4; label.data.set(image.data.subarray(from, from + width * 4), y * width * 4); }
  evenLight(label);
  return tooDark(label, 80) ? undefined : { image: label, left, top };
}

/**
 * What the photo really shows, when the edges are not clear enough to be sure of them: the paper in view, or else what is
 * printed right on the glass. Nothing without letters. A label cut off by the photo is left out if another one is whole.
 */
function inView(photo: Pixels, longer: Silhouette, strip: Strip, base: number): Seen[] {
  const { frame } = longer, seen: [number, number] = [toBottle(frame, frame.x, 0), toBottle(frame, frame.x, photo.height - 1)].map((v) => Math.max(frame.top, Math.min(frame.base, v))) as [number, number];
  const bend = findBend(strip, seen, toBottle(frame, photo.width / 2, photo.height / 2));
  const size = ({ box }: { box: LabelBox }) => box.bottom.v - box.top.v;
  const papers = findPaper(strip, seen, bend).map(({ box, cut }) => ({ box: settleBox(strip, box, { top: !cut.top, bottom: !cut.bottom }), cut }))
    .flatMap(({ box, cut }) => { const part = inPhoto(photo, longer, box); return part ? [{ box: part, cut }] : []; })
    .map((paper) => ({ ...paper, ...unroll(photo, longer, paper.box), inView: 'paper' as const })).filter(({ image }) => isPrinted(image) && isWritten(image)).sort((a, b) => size(b) - size(a));
  const [main, ...others] = papers;
  // Paper with no end in sight may be clear glass, as light as the paper on it.
  if (main && !(main.cut.top && main.cut.bottom)) {
    const other = others.find(({ cut }) => !cut.top && !cut.bottom);
    return other ? [main, other] : [main];
  }
  const all = findPrint(strip, [seen[0], Math.min(seen[1], base)], bend), box = all && inPhoto(photo, longer, all), print = box && { box, ...unroll(photo, longer, box), inView: 'print' as const };
  return print && isWritten(print.image) ? [print] : main ? [main] : [];
}

/** The part of a label that is in the photo: of a bottle wider than it, not the sides. Nothing when it goes past its ends. */
function inPhoto<T extends LabelBox>(photo: Pixels, { frame }: Silhouette, box: T): T | undefined {
  const inside = (u: number, f: number) => {
    const [x, y] = toPhoto(frame, u, heightAt(box.top, u) * (1 - f) + heightAt(box.bottom, u) * f), slack = 0.03 * frame.radius;
    return x > -slack && y > -slack && x < photo.width + slack && y < photo.height + slack;
  };
  const side = (edge: T['left'], step: number) => {
    let { u } = edge;
    while (Math.abs(u) > 0.3 && ![0.1, 0.5, 0.9].every((f) => toPhoto(frame, u, heightAt(box.top, u) * (1 - f) + heightAt(box.bottom, u) * f).every((value, i) => i || (value >= 0 && value < photo.width)))) u += step;
    return u === edge.u ? edge : { ...edge, u, open: false };
  };
  const fitted = { ...box, left: side(box.left, 0.02), right: side(box.right, -0.02) };
  const { left, right } = fitted, points = [0.05, 0.3, 0.5, 0.7, 0.95].flatMap((f) => [0.1, 0.3, 0.5, 0.7, 0.9].map((g) => inside(left.u + (right.u - left.u) * g, f)));
  return points.filter(Boolean).length > points.length * 0.9 ? fitted : undefined;
}

/** When the bottle cannot be told from the room, it is in the middle, almost as wide as the photo: where the camera asks for it. */
function supposed({ width, height }: Pixels): Silhouette {
  const radius = width * 0.45, end = height / 2 / radius;
  const widths = new Float32Array(Math.ceil(2 * end / 0.02)).fill(1);
  return { frame: { x: width / 2, y: height / 2, dx: 0, dy: 1, radius, taper: 0, top: -end, base: end }, widths, uneven: widths.slice().fill(0), corner: 0.1, step: 0.02, seen: { top: false, base: false }, body: [-end, end] };
}

/** What is known of the bottle from the front. */
export type Front = Pick<Appearance, 'profile'> & { label?: { bottom: number; top: number; width: number }; image?: Pixels };

/**
 * The label behind, from its close photo and as strictly as the one in front, and with it the second one that many bottles
 * have right above or below: both in one picture, with an outline each. Shape and size against the width of the bottle are
 * measured there, and how high it sits by the shoulder. Without a shoulder, it is supposed to be level with the front label.
 */
export async function analyseBack(photo: Pixels, findBottle: (photo: Pixels) => Promise<Mask>, { profile, label, image }: Front = {}): Promise<Pick<Analysis, 'label' | 'image'>> {
  const outlined = findSilhouette(photo, await findBottle(photo)), known = outlined && past(photo, outlined);
  const silhouette = known ? outlined : supposed(photo), longer = known ?? silhouette;
  const strip = straighten(photo, longer);
  let second: Seen | undefined;
  const strict = known && closeLabel(photo, silhouette, ({ image, box, outlines }) => {
    if (!isPrinted(image)) return false;
    const next = outlines ? undefined : findSecond(strip, box, [longer.frame.top, longer.frame.base]), other = next && inPhoto(photo, silhouette, next), seen = other && unroll(photo, silhouette, other);
    second = seen && isPrinted(seen.image) && isWritten(seen.image) ? { box: other, ...seen } : undefined;
    // Print right above or below is a label of its own when there is glass between them. A pair is taken from further away.
    return Boolean(second) || (inGuide(photo, silhouette, box).fills && !isPanel(photo, silhouette, box));
  });
  const sure = finished(strict ? [strict, ...(second ? [second] : [])] : []), seen = second || strict?.outlines ? [] : finished(inView(photo, longer, strip, silhouette.frame.base));
  const size = ([main]: Piece[]) => main ? main.arc ** 2 * main.done.image.width * main.done.image.height / main.image.width ** 2 : 0;
  // More paper in view than between the sure edges: these left out a part, or another label.
  const pieces = sure.length && (seen.length < 2 && size(seen) < 1.1 * size(sure)) ? sure : seen.length ? seen : sure, [found] = pieces;
  if (!found) return {};
  // The front photographed twice is not a label behind.
  if (image && label && (sameLabel(image, found.image) || sharpen(image, 2 * Math.asin(Math.min(1, label.width)), photo))) return {};
  const all = joined(pieces), high = all.arc * all.image.height / all.image.width * all.near;
  // Height of the bottle in body radii: from its outline, or from the front label, whose real proportions are known.
  const radius = Math.max(0, ...(profile ?? []).map(([, r]) => r));
  const measured = radius ? 1 / radius : label && image ? 2 * Math.asin(Math.min(1, label.width)) * image.height / image.width / (label.top - label.bottom) : USUAL.tall;
  const tall = Math.min(12, Math.max(4, measured)), natural = high / tall;
  // Between the base and the shoulder, or as high as the front label reaches.
  const ceiling = Math.max(USUAL.top, label?.top ?? 0), floor = Math.min(0.05, label?.bottom ?? 1);
  // One that seems too tall for it was seen from nearer than it looks: smaller, but whole.
  const smaller = Math.min(1, (ceiling - floor) / natural), share = natural * smaller;
  if (smaller < 0.5) return {};
  const base = profile && heightByShoulder(silhouette, profile), middle = label ? (label.top + label.bottom) / 2 : USUAL.top - share / 2;
  const placed = base === undefined ? middle - share / 2 : (base - all.bottom) / tall;
  const bottom = Math.max(floor, Math.min(ceiling - share, placed));
  return { image: all.image, label: { bottom: +bottom.toFixed(4), top: +(bottom + share).toFixed(4), width: front(all.arc * all.near * smaller), ...(all.outline && { outline: all.outline }) } };
}
