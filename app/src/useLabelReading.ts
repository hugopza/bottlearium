import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { isExampleBottle } from './examples.ts';
import type { BottleView, Photo } from './model.ts';
import { findOwned, readLabel } from './reader/index.ts';
import type { Quality, Reading } from './reader/index.ts';
import { chooseText, plain } from './reader/text.ts';

const reading = 'Llegint l’etiqueta…';
const unread = 'No s’ha pogut llegir l’etiqueta.';
const warnings: Record<NonNullable<Quality['reason']>, string> = {
  dark: 'La foto és fosca.',
  blurry: 'La foto ha sortit moguda.',
  far: 'L’ampolla es veu lluny.',
  'no-text': unread,
};

// Reads the photo in the background and fills the fields of `form` that are empty and that the user has not edited.
export function useLabelReading({ form, photo, active, bottles, onFill }: {
  form: RefObject<HTMLFormElement | null>; photo?: Photo; active: boolean; bottles: BottleView[]; onFill: () => void;
}) {
  const [message, setMessage] = useState('');
  const [review, setReview] = useState<ReadonlySet<string>>(new Set<string>());
  const [similar, setSimilar] = useState<string[]>([]);
  const [texts, setTexts] = useState<string[]>([]);
  const touched = useRef(new Set<string>());
  const filled = useRef(new Map<string, string>());
  const current = useRef<string>(undefined);
  const done = useRef<string>(undefined);
  const controller = useRef<AbortController>(undefined);

  function control(name: string) {
    return form.current?.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement | null | undefined;
  }

  function fill({ fields, lines, texts }: Reading, owned: BottleView[]) {
    const marks = new Set<string>();
    for (const [name, field] of Object.entries(fields)) {
      const input = control(name);
      if (!input || input.value || touched.current.has(name)) continue;
      input.value = String(field.value);
      input.setCustomValidity('');
      filled.current.set(name, input.value);
      if (field.review) marks.add(name);
      const details = input.closest('details');
      if (details && input.value) details.open = true;
    }
    setReview(marks);
    setTexts(texts);
    setSimilar(findOwned({ lines }, owned).map(({ bottle }) => bottle.id));
  }

  useEffect(() => {
    if (!active || !photo || done.current === photo.id) return;
    // A new photo discards what the previous one filled, never what the user typed.
    if (current.current !== photo.id) {
      for (const [name, value] of filled.current) {
        const input = control(name);
        if (input && input.value === value && !touched.current.has(name)) input.value = '';
      }
      filled.current.clear();
      current.current = photo.id;
      setReview(new Set());
      setSimilar([]);
      onFill();
    }
    const abort = new AbortController();
    controller.current = abort;
    const owned = bottles.filter(({ bottle }) => !isExampleBottle(bottle.id));
    setMessage(reading);
    readLabel(photo.blob, {
      signal: abort.signal,
      knownNames: [...new Set(owned.map(({ product }) => product.name))],
      knownProducers: [...new Set(owned.flatMap(({ product }) => product.producer ?? []))],
    }).then((result) => {
      if (abort.signal.aborted) return;
      done.current = photo.id;
      fill(result, owned);
      setMessage(result.quality.reason ? warnings[result.quality.reason] : '');
      onFill();
    }).catch(() => {
      if (abort.signal.aborted) return;
      done.current = photo.id;
      setMessage(unread);
    });
    return () => abort.abort();
  }, [active, photo?.id]);

  function cancel() {
    controller.current?.abort();
    setMessage((value) => value === reading ? '' : value);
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
