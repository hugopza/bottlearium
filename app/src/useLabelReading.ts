import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { isExampleBottle } from './examples.ts';
import { suggestCategory } from './appearance/category.ts';
import { holdLooks, lookIsReady } from './looks.ts';
import type { Appearance, BottleView } from './model.ts';
import { scanTitles } from './photos.ts';
import type { ScanPhotos } from './photos.ts';
import { findOwned, readLabel } from './reader/index.ts';
import type { Quality, Reading } from './reader/index.ts';
import { mergeReadings } from './reader/merge.ts';
import { chooseText, plain } from './reader/text.ts';

const sides = ['front', 'back'] as const;
const reading = { front: 'Llegint l’etiqueta de davant…', back: 'Llegint l’etiqueta de darrere…' };
const unread = 'no s’ha pogut llegir.';
const warnings: Record<NonNullable<Quality['reason']>, string> = {
  dark: 'la foto és fosca.',
  blurry: 'la foto ha sortit moguda.',
  far: 'es veu lluny.',
  'no-text': unread,
};

// Reads the labels in the background, first the front and then the back, and fills the fields of `form` that are empty
// and that the user has not edited.
export type LabelDraft = {
  touched: Set<string>; filled: Map<string, string>;
  /** By photo, so taking one again does not read the other. null: it could not be read. */
  readings: Map<string, Reading | null>;
};

export function useLabelReading({ form, photos, active, bottles, look, draft, onFill }: {
  form: RefObject<HTMLFormElement | null>; photos: ScanPhotos; active: boolean; bottles: BottleView[];
  /** How the bottle looks, once it is known: it helps to tell the category. */ look?: Appearance;
  /** What was read and edited before leaving the form. */ draft: Partial<LabelDraft>; onFill: () => void;
}) {
  const [message, setMessage] = useState('');
  const [review, setReview] = useState<ReadonlySet<string>>(new Set<string>());
  const [similar, setSimilar] = useState<string[]>([]);
  const [texts, setTexts] = useState<string[]>([]);
  const touched = useRef(draft.touched ??= new Set<string>());
  const filled = useRef(draft.filled ??= new Map<string, string>());
  const readings = useRef(draft.readings ??= new Map<string, Reading | null>());
  const controller = useRef<AbortController>(undefined);
  const seen = useRef(look);
  seen.current = look;

  const knownOf = (owned: BottleView[]) => ({
    knownNames: [...new Set(owned.map(({ product }) => product.name))],
    knownProducers: [...new Set(owned.flatMap(({ product }) => product.producer ?? []))],
  });
  const readingOf = (side: typeof sides[number]) => readings.current.get(photos[side]?.id ?? '');

  function control(name: string) {
    return form.current?.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement | null | undefined;
  }

  // Leaves in the form what both labels say now, and never what the user typed.
  function fill(owned: BottleView[]) {
    const front = readingOf('front'), back = readingOf('back');
    const known = knownOf(owned), { fields: written, texts } = mergeReadings(front, back, known);
    const category = written.category ?? suggestCategory({ fields: written, lines: [...front?.lines ?? [], ...back?.lines ?? []] }, look);
    const fields: Record<string, { value: unknown; review: boolean }> = category ? { ...written, category } : written;
    const marks = new Set<string>();
    let changed = false;
    for (const name of new Set([...filled.current.keys(), ...Object.keys(fields)])) {
      const input = control(name);
      if (!input || touched.current.has(name) || input.value !== (filled.current.get(name) ?? '')) continue;
      const field = fields[name];
      const before = input.value;
      input.value = field ? String(field.value) : '';
      if (input.value !== before) changed = true;
      if (!field) { filled.current.delete(name); continue; }
      input.setCustomValidity('');
      filled.current.set(name, input.value);
      if (field.review) marks.add(name);
      const details = input.closest('details');
      if (details && input.value) details.open = true;
    }
    setReview(marks);
    setTexts(texts);
    setSimilar(front ? findOwned(front, owned).map(({ bottle }) => bottle.id) : []);
    if (changed) onFill();
  }

  useEffect(() => {
    if (!active) return;
    const abort = new AbortController();
    let release = holdLooks();
    controller.current = abort;
    const owned = bottles.filter(({ bottle }) => !isExampleBottle(bottle.id));
    async function read() {
      fill(owned);
      for (const side of sides) {
        const photo = photos[side];
        if (!photo || readings.current.has(photo.id)) continue;
        // The bottle is drawn before the long text behind is read.
        if (side === 'back' && !seen.current && (photos.front ?? photos.whole)) {
          release();
          await lookIsReady(photos, abort.signal);
          if (abort.signal.aborted) return;
          release = holdLooks();
        }
        setMessage(reading[side]);
        const result = await readLabel(photo.blob, {
          signal: abort.signal,
          ...knownOf(owned),
        }).catch(() => null);
        if (abort.signal.aborted) return;
        readings.current.set(photo.id, result);
        fill(owned);
      }
      setMessage(sides.flatMap((side) => {
        if (!photos[side]) return [];
        const result = readingOf(side);
        const problem = result ? result.quality.reason && warnings[result.quality.reason] : unread;
        return problem ? [`${scanTitles[side].full}: ${problem}`] : [];
      }).join(' '));
    }
    void read().finally(() => release());
    return () => { abort.abort(); release(); };
  }, [active, photos.front?.id, photos.back?.id]);

  useEffect(() => {
    if (active && look) fill(bottles.filter(({ bottle }) => !isExampleBottle(bottle.id)));
  }, [look]);

  function cancel() {
    controller.current?.abort(); // Also lets the looks go on, once the reader has stopped.
    setMessage((value) => Object.values(reading).includes(value) ? '' : value);
  }

  function touch(name: string) {
    touched.current.add(name);
    setReview((marks) => marks.has(name) ? new Set([...marks].filter((mark) => mark !== name)) : marks);
  }

  function suggestions(target: 'name' | 'producer') {
    if (!review.has(target)) return [];
    const current = plain(control(target)?.value ?? '');
    return texts.filter(text => plain(text) !== current);
  }

  function choose(target: 'name' | 'producer', text: string, keyboard: boolean) {
    const changes = chooseText(target, text, control('name')!.value, control('producer')!.value);
    for (const [key, value] of Object.entries(changes)) {
      const input = control(key)!;
      input.value = value;
      input.setCustomValidity('');
      touch(key);
    }
    onFill();
    // Focusing after a tap would open the phone's keyboard.
    if (keyboard) control(target)?.focus();
  }

  return { message: active ? message : '', review, similar, cancel, touch, suggestions, choose };
}
