// Everything the drawing needs, from the pixels of the photos.
import type { Appearance } from '../model.ts';
import { place, sameLabel, sharpen } from './align.ts';
import { readColours } from './colours.ts';
import type { Pixels } from './image.ts';
import { evenLight, findLabel, straighten, tooDark, trim, unroll, wholeSides } from './label.ts';
import type { Curve, LabelBox } from './label.ts';
import { findSilhouette, outline, toBottle, toPhoto } from './silhouette.ts';
import type { Mask, Silhouette } from './silhouette.ts';

export type Analysis = Omit<Appearance, 'label'> & { label?: Omit<NonNullable<Appearance['label']>, 'id' | 'blob'>; image?: Pixels };

const USUAL = { tall: 8.2, top: 0.62 }; // A wine bottle: height in body radii, and where its label ends.

function labelOf(photo: Pixels, silhouette: Silhouette, strip = straighten(photo, silhouette)) {
  const box = findLabel(strip, silhouette);
  return box && { box, ...unroll(photo, silhouette, box) };
}

/** The label in its own photo, taken with it inside the guide of the camera. */
function closeLabel(photo: Pixels, mask: Mask) {
  const silhouette = findSilhouette(photo, mask);
  if (!silhouette) return;
  // The bottle goes on past both ends of the photo, whatever the mask says.
  const { frame } = silhouette, end = (y: number) => toBottle(frame, frame.x + (y - frame.y) * frame.dx / frame.dy, y);
  const top = Math.min(frame.top, end(0)), base = Math.max(frame.base, end(photo.height - 1));
  const longer = { ...silhouette, frame: { ...frame, top, base }, body: [Math.min(silhouette.body[0], frame.top + 0.15), base] as [number, number] };
  const strip = straighten(photo, longer);
  for (const found of [labelOf(photo, silhouette), labelOf(photo, longer, strip)]) if (found && wholeSides(trim(found.image))) return found;
  // It is known to be there: less is asked of its edges, but it has to fill the guide.
  const box = findLabel(strip, longer, true);
  if (!box) return;
  const from = toPhoto(frame, 0, box.top.v)[1] / photo.height, to = toPhoto(frame, 0, box.bottom.v)[1] / photo.height;
  const wide = (box.right.u - box.left.u) * frame.radius / photo.width;
  if (Math.abs((from + to) / 2 - 0.5) < 0.15 && (to - from > 0.5 || wide > 0.5)) {
    const found = { box, ...unroll(photo, longer, box) };
    if (wholeSides(trim(found.image))) return found;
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
export async function analyse({ whole, close }: { whole?: Pixels; close?: Pixels }, findBottle: (photo: Pixels) => Promise<Mask>): Promise<Analysis> {
  const result: Analysis = {}, silhouette = whole && findSilhouette(whole, await findBottle(whole));
  let sharp: Pixels | undefined, scale: ((v: number) => number) | undefined;
  if (whole && silhouette) {
    const strip = straighten(whole, silhouette), found = labelOf(whole, silhouette, strip), box: LabelBox | undefined = found?.box;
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
    if (capsuleFrom !== undefined) result.capsuleFrom = scale(capsuleFrom);
    const profile = outline(silhouette, hang);
    if (profile) result.profile = profile;
    if (found && placed) {
      sharp = close && sharpen(found.image, found.arc, close);
      result.image = sharp ?? found.image;
      result.label = { bottom: scale(level(found.box.bottom)), top: scale(level(found.box.top)), width: front(found.arc) };
    } else if (!placed) scale = undefined;
  }
  if (close && !sharp) {
    const found = closeLabel(close, await findBottle(close));
    if (found && result.image) {
      if (sameLabel(result.image, found.image)) result.image = found.image;
    } else if (found) {
      const tall = found.arc * found.image.height / found.image.width;
      const middle = whole && silhouette && scale && place(found.image, found.arc, whole);
      // Without a photo to tell, the label goes where most do.
      const top = middle && scale ? scale(toBottle(silhouette!.frame, ...middle) - tall / 2) : USUAL.top;
      const bottom = middle && scale ? scale(toBottle(silhouette!.frame, ...middle) + tall / 2) : +Math.max(0.05, USUAL.top - tall / USUAL.tall).toFixed(4);
      if (bottom > 0 && top < 0.9) {
        result.image = found.image;
        result.label = { bottom, top, width: front(found.arc) };
      }
    }
  }
  if (result.image) {
    result.image = trim(result.image);
    evenLight(result.image);
    if (tooDark(result.image)) { delete result.image; delete result.label; }
  }
  return result;
}
