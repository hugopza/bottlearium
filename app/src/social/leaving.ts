import { isId } from './supabase.ts';
import { keepAll, openBase } from './sync.ts';

// What an account leaves on this device when it is deleted. It goes the next time that the app opens, when nothing of it is in use,
// and only once the server has said that the account is gone. What nobody owns, and what belongs to other people, is never touched.

type Kept = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
export const leavingKey = 'bottlearium-leaving';
/** Asked: it was sent, and the answer may have been lost. Until it is known, the collection must not be changed. */
type Step = 'asked' | 'deleted';
/** `keep`: what it has must be in the collection of nobody before it goes. */
type Note = { step: Step; keep: boolean };

export function leavingNotes(storage: Kept = localStorage) {
  const read = (): Record<string, Note> => { try { return JSON.parse(storage.getItem(leavingKey) ?? '{}') ?? {}; } catch { return {}; } };
  return {
    of: (person: string): Note | undefined => read()[person],
    note(person: string, step: Step, keep: boolean) { storage.setItem(leavingKey, JSON.stringify({ ...read(), [person]: { step, keep } })); },
    drop(person: string) {
      const { [person]: _, ...rest } = read();
      if (Object.keys(rest).length) storage.setItem(leavingKey, JSON.stringify(rest)); else storage.removeItem(leavingKey);
    },
    deleted: () => Object.entries(read()).flatMap(([person, { step }]) => step === 'deleted' && isId(person) ? [person] : []),
  };
}

/** Whether it is gone by now. Another tab may still hold it: then it goes when that one closes. */
const removeDatabase = (name: string) => new Promise<boolean>((resolve) => {
  const removing = indexedDB.deleteDatabase(name);
  removing.onsuccess = () => resolve(true);
  removing.onerror = removing.onblocked = () => resolve(false);
});

/** What another tab changed after the copy was made. */
async function keepRest(person: string) {
  const guest = await openBase(null);
  try {
    const base = await openBase(person);
    try { await keepAll(guest, base); } finally { base.close(); }
  } finally { guest.close(); }
}

/** The collections, with their photos and what they had to sync, of the accounts that were deleted. What could not go stays noted. */
export async function removeLeft(notes = leavingNotes()) {
  for (const person of notes.deleted()) {
    if (notes.of(person)?.keep) {
      try { await keepRest(person); } catch { continue; }
      // Only once: what is deleted from the copy afterwards must not return.
      notes.note(person, 'deleted', false);
    }
    // Pictures drawn from the labels are kept together for everybody, and are drawn again when needed.
    const gone = await Promise.all([`bottlearium-${person}`, `bottlearium-${person}-sync`, 'bottlearium-pictures'].map(removeDatabase));
    if (gone.every(Boolean)) notes.drop(person);
  }
}
