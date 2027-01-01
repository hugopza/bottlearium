import type { CellarBottle } from './cellar3d/index.js';
import { exampleBottles } from './examples.ts';
import type { BottleView } from './model.ts';
import { examplePeople } from './social/examples.ts';

const examples = new Set([...exampleBottles, ...examplePeople.flatMap(({ bottles }) => bottles)].map(({ bottle }) => bottle.id));

/** What both drawings need. The photos show the whole scene: only what was read from them is used. */
export const toDrawing = ({ bottle, product, edition, geometry }: BottleView): CellarBottle => ({
  id: bottle.id, name: product.name, vintage: edition.vintage, origin: product.origin, category: product.category,
  shape: geometry?.shape, appearance: bottle.appearance ?? (bottle.labels?.back ? {} : undefined), example: examples.has(bottle.id),
});

const blank = new Blob([]);
/** The same, seen from behind too: plain paper, as high as the front label, while the one there is being read. */
export function toTurning(view: BottleView): CellarBottle {
  const bottle = toDrawing(view), { label } = bottle.appearance ?? {};
  return lacksBack(view) ? { ...bottle, appearance: { ...bottle.appearance, backLabel: { bottom: label?.bottom ?? 0.3, top: label?.top ?? 0.6, width: Math.min(label?.width ?? 0.8, 0.9), blob: blank } } } : bottle;
}

/** The photos are still being read. Afterwards there is always an appearance, even an empty one. */
export const isBeingRead = ({ bottle }: BottleView) => !bottle.appearance && !examples.has(bottle.id) && Boolean(bottle.photo ?? bottle.labels?.front);

/** Nothing to draw yet: the photos are being read, or the label is on its way. Plain paper would look like a label that failed. */
export const isWaiting = (view: BottleView) => isBeingRead(view) || Boolean(view.bottle.labelComing && !view.bottle.appearance?.label);

/** The drawing can already be shown, but the photo of the back is still to be looked at. */
export function lacksBack(view: BottleView) {
  const { labels, backRead, appearance } = view.bottle;
  return Boolean(labels?.back) && !isBeingRead(view) && (backRead ? backRead !== labels!.back!.id : !appearance?.backLabel);
}
