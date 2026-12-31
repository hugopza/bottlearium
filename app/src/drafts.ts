/** What is left halfway in the forms, for example by going to another page. It lasts while the app is open. */
const drafts = new Map<string, { base: string; draft: object }>();

/**
 * The draft of one form, to be filled in as the user goes. `key` tells the forms apart, and `base` is what was saved when
 * it was started: once that changes, the draft no longer counts.
 */
export function openDraft<T extends object>(key: string, base = ''): Partial<T> {
  const kept = drafts.get(key);
  if (kept?.base === base) return kept.draft as Partial<T>;
  const draft: Partial<T> = {};
  drafts.set(key, { base, draft });
  return draft;
}

/** Saved or discarded. Whoever still holds it can no longer bring it back. */
export function closeDraft(key: string) { drafts.delete(key); }
