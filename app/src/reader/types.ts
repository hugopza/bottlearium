import type { Category } from '../model.ts';

export type Line = { text: string; score: number; x: number; y: number; width: number; height: number; angle?: number };
export type Field<T> = { value: T; confidence: number; review: boolean };
export type Fields = {
  name?: Field<string>; producer?: Field<string>; vintage?: Field<string>; origin?: Field<string>;
  volume?: Field<number>; abv?: Field<number>; category?: Field<Category>;
};
export type Quality = { ok: boolean; reason?: 'dark' | 'blurry' | 'no-text' | 'far'; light: number; sharpness: number; textWidth: number };
export type Reading = { fields: Fields; texts: string[]; lines: Line[]; quality: Quality };
export type Known = { knownProducers: string[]; knownNames: string[] };
export type ReadErrorCode = 'aborted' | 'timeout' | 'model' | 'image' | 'failed';
