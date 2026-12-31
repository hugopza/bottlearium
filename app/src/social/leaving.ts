import { SessionError, type AccountSession } from './session.ts';
import { isId } from './supabase.ts';
import { keepAll, openBase, type Base } from './sync.ts';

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

type Session = Pick<AccountSession, 'getState' | 'start' | 'person' | 'isGone' | 'bringAll' | 'deleteAccount'>;
/** Brings everything of the account to the collection of nobody. If it is already gone, what there is here. */
export async function keepCopy(session: Pick<Session, 'bringAll'>, base: Base) {
  const elsewhere = await session.bringAll(base).catch((error) => {
    if (error instanceof SessionError && error.problem === 'noProfile') return [];
    throw error;
  });
  const guest = await openBase(null);
  try { await keepAll(guest, base, elsewhere); } finally { guest.close(); }
}

/** Deletes the account of this collection, also when it is not known whether an earlier attempt did. Nothing may change it meanwhile. */
export async function sendDeletion(session: Session, base: Base, notes = leavingNotes(), confirmed?: () => void) {
  const person = base.person!, keep = notes.of(person)?.keep ?? true;
  notes.note(person, 'asked', keep);
  if (session.getState().status === 'offline') await session.start();
  if (session.getState().status === 'offline') throw new SessionError('offline');
  if (session.person() !== person && !session.isGone(person)) throw new SessionError('otherPerson');
  // Every time: another device may have added something since the last attempt.
  if (keep) await keepCopy(session, base);
  await session.deleteAccount(person, () => { notes.note(person, 'deleted', keep); confirmed?.(); });
}

/** Whether it is gone by now. Another tab may still hold it: then it goes when that one closes. */
const removeDatabase = (name: string) => new Promise<boolean>((resolve) => {
  const removing = indexedDB.deleteDatabase(name);
  removing.onsuccess = () => resolve(true);
  removing.onerror = removing.onblocked = () => resolve(false);
});

// Pictures drawn from the labels are kept together for everybody, and are drawn again when needed.
const removeCollection = async (person: string) =>
  (await Promise.all([`bottlearium-${person}`, `bottlearium-${person}-sync`, 'bottlearium-pictures'].map(removeDatabase))).every(Boolean);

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
    if (await removeCollection(person)) notes.drop(person);
  }
}

const forgetKey = 'bottlearium-forget';
/** Who signed out asking for their collection to go from this device. Their account is as it was. */
export function forgetNotes(storage: Kept = localStorage) {
  const all = (): string[] => { try { return (JSON.parse(storage.getItem(forgetKey) ?? '[]') as string[]).filter(isId); } catch { return []; } };
  const save = (people: string[]) => { if (people.length) storage.setItem(forgetKey, JSON.stringify(people)); else storage.removeItem(forgetKey); };
  return { all, add(person: string) { save([...new Set([...all(), person])]); }, drop(person: string) { save(all().filter((other) => other !== person)); } };
}

/** Like removeLeft, the next time that the app opens. If anything is not in the account by then, or they are back, it stays. */
export async function removeForgotten(signedIn: string | null, notes = forgetNotes()) {
  for (const person of notes.all()) {
    if (person !== signedIn) {
      const base = await openBase(person);
      let count;
      try { count = await base.pending(); } finally { base.close(); }
      if (!count && !await removeCollection(person)) continue;
    }
    notes.drop(person);
  }
}
