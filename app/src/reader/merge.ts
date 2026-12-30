import type { Field, Fields } from './types.ts';

/** The front names the bottle. The back only adds what is missing; when they disagree the front stays, to be checked. */
export function mergeFields(front: Fields = {}, back: Fields = {}): Fields {
  const merged: Record<string, Field<unknown>> = { ...front };
  for (const [key, field] of Object.entries(back)) {
    if (key === 'name' || key === 'producer') continue;
    const own = merged[key];
    if (!own) merged[key] = field;
    else if (own.value !== field.value) merged[key] = { ...own, review: true };
  }
  return merged as Fields;
}
