import { isId } from './supabase.ts';

// What an account leaves on this device when it is deleted. It goes the next time that the app opens, when nothing of it is in use,
// and only once the server has said that the account is gone. What nobody owns, and what belongs to other people, is never touched.

type Kept = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const key = 'bottlearium-leaving';
/** Asked: it was sent, and the answer may have been lost. */
type Step = 'asked' | 'deleted';

export function leavingNotes(storage: Kept = localStorage) {
  const read = (): Record<string, Step> => { try { return JSON.parse(storage.getItem(key) ?? '{}') ?? {}; } catch { return {}; } };
  return {
    step: (person: string): Step | undefined => read()[person],
    note(person: string, step: Step) { storage.setItem(key, JSON.stringify({ ...read(), [person]: step })); },
    drop(person: string) {
      const { [person]: _, ...rest } = read();
      if (Object.keys(rest).length) storage.setItem(key, JSON.stringify(rest)); else storage.removeItem(key);
    },
    deleted: () => Object.entries(read()).flatMap(([person, step]) => step === 'deleted' && isId(person) ? [person] : []),
  };
}

/** Whether it is gone by now. Another tab may still hold it: then it goes when that one closes. */
const removeDatabase = (name: string) => new Promise<boolean>((resolve) => {
  const removing = indexedDB.deleteDatabase(name);
  removing.onsuccess = () => resolve(true);
  removing.onerror = removing.onblocked = () => resolve(false);
});

/** The collections, with their photos and what they had to sync, of the accounts that were deleted. What could not go stays noted. */
export async function removeLeft(notes = leavingNotes()) {
  for (const person of notes.deleted()) {
    // Pictures drawn from the labels are kept together for everybody, and are drawn again when needed.
    const gone = await Promise.all([`bottlearium-${person}`, `bottlearium-${person}-sync`, 'bottlearium-pictures'].map(removeDatabase));
    if (gone.every(Boolean)) notes.drop(person);
  }
}
