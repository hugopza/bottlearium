import type { CellarBottle } from './index.js';

type Box = { x: number; y: number; width: number; height: number; fill: string };
/** Millimetres, plus the share of a common box (as tall as the tallest bottle) that this one fills. */
export type Outline = { ratio: number; height: number; viewBox: string; body: string; fill: string; cap: Box; label: Box };
export function outline(bottle: CellarBottle): Outline;
export function keyOf(bottle: CellarBottle): string;
/** URL of a picture that is already at hand. */
export function ready(key: string): string | undefined;
/** Asks for a picture. `show` may run at once. Call the result when the picture is no longer needed. */
export function request(key: string, bottle: CellarBottle, show: (url: string) => void): () => void;
