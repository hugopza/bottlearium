// Everything the drawing needs, from the pixels of the photos.
import type { Appearance } from '../model.ts';
import { place, sameLabel, sharpen } from './align.ts';
import { readColours } from './colours.ts';
import { luma } from './image.ts';
import type { Pixels } from './image.ts';
import { cutsDrawing, evenLight, findLabel, isPrinted, straighten, tooDark, trim, unroll, wholeSides } from './label.ts';
import type { Curve, LabelBox, Strip } from './label.ts';
import { coverOutside, coversSides, cutOutlines, findShape, onLabel, withoutGlass } from './shape.ts';
import type { Outlines } from './shape.ts';
import { findSilhouette, outline, toBottle, toPhoto } from './silhouette.ts';
import type { Mask, Silhouette } from './silhouette.ts';

export type Analysis = Omit<Appearance, 'label'> & { label?: Omit<NonNullable<Appearance['label']>, 'id' | 'blob'>; image?: Pixels };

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

/** The label in its own photo, taken with it inside the guide of the camera. */
function closeLabel(photo: Pixels, silhouette?: Silhouette): Found | undefined {
  if (!silhouette) return;
  // The bottle goes on past both ends of the photo, whatever the mask says.
  const { frame } = silhouette, end = (y: number) => toBottle(frame, frame.x + (y - frame.y) * frame.dx / frame.dy, y);
  const top = Math.min(frame.top, end(0)), base = Math.max(frame.base, end(photo.height - 1));
  const longer = { ...silhouette, frame: { ...frame, top, base }, body: [Math.min(silhouette.body[0], frame.top + 0.15), base] as [number, number] };
  const strip = straighten(photo, longer);
  // With the shoulder in the photo, an oval label can be seen as in the photo of the whole bottle.
  const shoulder = silhouette.body[0] > frame.top + 0.4, strict = [labelOf(photo, silhouette, undefined, shoulder), labelOf(photo, longer, strip, false)];
  // From end to end of the photo it would be all bottle.
  const fits = ({ box }: Found) => box.bottom.v - box.top.v < 0.92 * (base - top);
  for (const found of strict) if (found && (found.outlines ? found.box.oval : whole(found) && fits(found))) return found;
  // It is known to be there: less is asked of its edges, but it has to fill the guide.
  const box = findLabel(strip, longer, true);
  if (!box) {
    return shapeOf(photo, longer, strip, true);
  }
  const from = toPhoto(frame, 0, box.top.v)[1] / photo.height, to = toPhoto(frame, 0, box.bottom.v)[1] / photo.height;
  const wide = (box.right.u - box.left.u) * frame.radius / photo.width;
  if (Math.abs((from + to) / 2 - 0.5) < 0.15 && (to - from > 0.5 || wide > 0.5)) {
    const found = { box, ...unroll(photo, longer, box) };
    if (whole(found) && fits(found) && coversSides(strip, longer, box)) return found;
  }
}

/** Where an edge meets the sides of the bottle, level with the axis. */
const level = ({ v, sag }: Curve) => v - sag;
/** Seen from the front, with the label turned to the middle. */
const front = (arc: number) => +Math.sin(Math.min(Math.PI, arc) / 2).toFixed(4);

/**
 * `whole` shows the bottle and `close` its label; either may be missing. Shape, colours and the place of the label come
 * from the first, and the pixels of the label from the second whenever it clearly shows the same one.
 */
export async function analyse({ whole: far, close }: { whole?: Pixels; close?: Pixels }, findBottle: (photo: Pixels) => Promise<Mask>): Promise<Analysis> {
  const result: Analysis = {}, silhouette = far && findSilhouette(far, await findBottle(far));
  let sharp: Pixels | undefined, outlines: Outlines | undefined, oval: boolean | undefined, scale: ((v: number) => number) | undefined;
  if (far && silhouette) {
    const strip = straighten(far, silhouette), found = labelOf(far, silhouette, strip), box: LabelBox | undefined = found?.box;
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
    if (outlines) coverOutside(result.image, outlines);
    // An oval was measured: nothing of the glass is left in it.
    const cut = oval ? trim(result.image, 0) : outlines ? trim(result.image, 0.12, 0.08, true) : trim(result.image);
    if (outlines && result.label) result.label.outline = cutOutlines(outlines, result.image, cut);
    result.image = { data: cut.data, width: cut.width, height: cut.height };
    evenLight(result.image);
    if (tooDark(result.image)) { delete result.image; delete result.label; }
  }
  return result;
}
