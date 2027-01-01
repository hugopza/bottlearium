import type { CellarBottle } from './index.js';

export type Live = {
  readonly canvas: HTMLCanvasElement;
  /** Whether there is a label behind. */
  readonly back: boolean;
  /** Changes the label behind, and nothing else, for that of this bottle. */
  renew(bottle: CellarBottle): Promise<void>;
  /** Adds it to the box of the picture, which is this tall, in % of the box. */
  show(over: HTMLElement, height: number): void;
  /** Angle in radians, 0 as in the picture. zoom: how much larger the page shows it. */
  draw(angle: number, zoom?: number): void;
  /** Bottom and top of the label in view, as fractions of the canvas from its base. */
  label(angle: number): number[];
  dispose(): void;
};
/** Rejects, leaving nothing behind, without WebGL or when it is no longer wanted. */
export function createLive(bottle: CellarBottle, wanted?: () => boolean): Promise<Live>;
