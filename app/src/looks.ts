// Reads in the background how the photographed bottles look: for the open form, and for the saved bottles that lack it.
import { useEffect, useMemo, useState } from 'react';
import { DownloadError, readAppearance, readBackLabel } from './appearance/index.ts';
import { isBeingRead, lacksBack } from './bottleLook.ts';
import type { Appearance, Bottle, LabelPicture, Photo } from './model.ts';
import type { ScanPhotos } from './photos.ts';
import type { CollectionStore } from './storage.ts';

type Job = { result: Promise<unknown>; wanted: number; dropped: AbortController };
type Running = { controller: AbortController; behind: boolean };

const jobs = new Map<string, Job>(), reading = new Set<Running>();
let holds = 0, fronts = 0, resume: (() => void)[] = [];

const goOn = () => { for (const go of resume.splice(0)) go(); };

/** Stops the work while the camera or the label reader needs the device. Returns the function that lets it go on. */
export function holdLooks() {
  let held = true;
  holds++;
  for (const { controller } of reading) controller.abort();
  return () => {
    if (!held) return;
    held = false;
    if (!--holds) goOn();
  };
}

/** What draws the bottle goes first: a label behind waits for it, and starts again if it had already begun. */
async function work<T>(read: (signal: AbortSignal) => Promise<T>, behind: boolean, dropped: AbortSignal): Promise<T> {
  if (!behind) {
    fronts++;
    for (const running of reading) if (running.behind) running.controller.abort();
  }
  try {
    for (;;) {
      while (holds || (behind && fronts)) await new Promise<void>((go) => resume.push(go));
      dropped.throwIfAborted();
      const controller = new AbortController(), drop = () => controller.abort(), running = { controller, behind };
      reading.add(running);
      dropped.addEventListener('abort', drop);
      try { return await read(controller.signal); }
      catch (error) { if (dropped.aborted || !controller.signal.aborted) throw error; }
      finally { reading.delete(running); dropped.removeEventListener('abort', drop); }
    }
  } finally {
    if (!behind && !--fronts) goOn();
  }
}

/** The form and the list may ask for the same photos: they are read once. The work ends when nobody wants it. */
function shared<T>(key: string, read: (signal: AbortSignal) => Promise<T>, behind: boolean, signal?: AbortSignal): Promise<T> {
  let job = jobs.get(key);
  if (!job) {
    const dropped = new AbortController(), result = work(read, behind, dropped.signal);
    job = { result, wanted: 0, dropped };
    jobs.set(key, job);
    const forget = () => { if (jobs.get(key)?.result === result) jobs.delete(key); };
    result.then(forget, forget);
  }
  const { dropped } = job, own = job;
  own.wanted++;
  signal?.addEventListener('abort', () => {
    if (--own.wanted) return;
    if (jobs.get(key) === own) jobs.delete(key);
    dropped.abort();
  }, { once: true });
  return own.result as Promise<T>;
}

const keyOf = ({ front, whole }: ScanPhotos) => `${front?.id ?? ''}|${whole?.id ?? ''}`;
/** Ends when the bottle of these photos is known, or cannot be. */
export const lookIsReady = (photos: ScanPhotos, signal: AbortSignal) => new Promise<void>((done) => {
  signal.addEventListener('abort', () => done(), { once: true });
  lookOf(photos, signal).then(() => done(), () => done());
});

const lookOf = (photos: ScanPhotos, signal?: AbortSignal) =>
  shared(keyOf(photos), (stop) => readAppearance({ front: photos.front?.blob, whole: photos.whole?.blob }, stop), false, signal);

// The front is drawn as soon as it is known, and it needs the device more: the label behind waits until it can be seen.
// Out of sight it is not drawn, so the wait has an end.
const SETTLE = 1000, LONGEST = 15000;
const settled = (stop: AbortSignal) => new Promise<void>((go, no) => {
  const since = Date.now();
  let timer = setTimeout(function look() {
    if (document.querySelector('.scan-drawing .waiting') && Date.now() - since < LONGEST) timer = setTimeout(look, 300);
    else go();
  }, SETTLE);
  stop.addEventListener('abort', () => { clearTimeout(timer); no(stop.reason); }, { once: true });
});

const backKeyOf = (back: Photo, look?: Appearance) => `back|${back.id}|${look?.label?.id ?? ''}`;
const backOf = (back: Photo, look?: Appearance, signal?: AbortSignal) =>
  shared(backKeyOf(back, look), async (stop) => { await settled(stop); return readBackLabel(back.blob, look, stop); }, true, signal);

/**
 * How the bottle of the form looks: `look` is `undefined` while the front is being read, or without photos, and does not
 * change when the label behind arrives. `appearance` is both, and `backRead` the photo of the back already looked at.
 */
export function useLook(photos: ScanPhotos, active: boolean, known?: Pick<Bottle, 'appearance' | 'backRead'>): { look?: Appearance; appearance?: Appearance; backRead?: string } {
  const key = keyOf(photos), { back } = photos;
  const [front, setFront] = useState<{ key: string; appearance: Appearance } | undefined>(() =>
    known?.appearance && { key, appearance: known.appearance });
  const look = front?.key === key ? front.appearance : undefined;
  const missing = !look && Boolean(photos.front ?? photos.whole);
  useEffect(() => {
    if (!active || !missing) return;
    const abort = new AbortController();
    lookOf(photos, abort.signal).then((appearance) => { if (!abort.signal.aborted) setFront({ key, appearance }); }, () => {});
    // A moment later: the list goes on with it when the bottle has just been saved.
    return () => { setTimeout(() => abort.abort(), 1000); };
  }, [active, key, missing]);

  const backKey = back && backKeyOf(back, look);
  const [behind, setBehind] = useState<{ key: string; label?: LabelPicture } | undefined>(() =>
    known && backKey && (known.backRead ? known.backRead === back.id : known.appearance?.backLabel) ? { key: backKey, label: known.appearance?.backLabel } : undefined);
  const unread = Boolean(back) && !missing && behind?.key !== backKey;
  useEffect(() => {
    if (!active || !unread || !back || !backKey) return;
    const abort = new AbortController();
    backOf(back, look, abort.signal).then((label) => { if (!abort.signal.aborted) setBehind({ key: backKey, label }); }, () => {});
    return () => { setTimeout(() => abort.abort(), 1000); };
  }, [active, backKey, unread]);

  const read = behind && behind.key === backKey ? behind : undefined, label = read?.label;
  const appearance = useMemo(() => {
    if (!look && !label) return;
    const { backLabel: _, ...rest } = look ?? {};
    return label ? { ...rest, backLabel: label } : rest;
  }, [look, label]);
  // Without the front there is nothing to save yet.
  return missing ? {} : { look, appearance, backRead: read && back?.id };
}

// A photo that fails, or that closes the page by taking all its memory, is not tried for ever.
const TRIES = 2, storageKey = (key: string) => `bottlearium-look-${key}`;
function count(key: string, change: number) {
  try {
    const tries = Math.max(0, Number(localStorage.getItem(storageKey(key)) ?? 0) + change);
    if (tries) localStorage.setItem(storageKey(key), String(tries));
    else localStorage.removeItem(storageKey(key));
    return tries;
  } catch { return 0; }
}
const forgetCount = (key: string) => { try { localStorage.removeItem(storageKey(key)); } catch { /* Nothing kept. */ } };

/** Tries a few times. `undefined` when it cannot be read, and an error when the models could not be downloaded. */
async function patiently<T>(key: string, read: () => Promise<T>): Promise<{ value: T } | undefined> {
  // Leaving the page is not a failure.
  const leave = () => { count(key, -1); };
  addEventListener('pagehide', leave);
  try {
    for (let failures = 0; count(key, 1) <= TRIES && failures < TRIES; failures++) {
      try { return { value: await read() }; }
      catch (error) { if (error instanceof DownloadError) { count(key, -1); throw error; } }
    }
  } finally { removeEventListener('pagehide', leave); }
}

// Reading may fail for reasons of the moment, such as memory: what could not be read is tried again another day.
const FAILED = 'bottlearium-back-failed', LATER = 12 * 3600 * 1000;
type Failed = Record<string, number>;
const failedBacks = (): Failed => { try { return JSON.parse(localStorage.getItem(FAILED) ?? '{}'); } catch { return {}; } };
const keepFailed = (failed: Failed) => { try { localStorage.setItem(FAILED, JSON.stringify(failed)); } catch { /* Not tried again. */ } };

const AGAIN = 'bottlearium-back-again-3';
/** Once on each device, backs in which an earlier version found nothing; and those that failed, when it is time. */
async function lookAgain(store: CollectionStore) {
  let again = false;
  try { again = !localStorage.getItem(AGAIN); } catch { /* Without memory of it, it would be done every time. */ }
  if (again) { await store.forgetBackRead(); localStorage.setItem(AGAIN, '1'); }
  const failed = failedBacks(), due = Object.keys(failed).filter((id) => Date.now() - failed[id] > LATER);
  if (!due.length) return;
  await store.forgetBackRead(due);
  for (const id of due) delete failed[id];
  keepFailed(failed);
}

const PAIRS = 'bottlearium-back-pairs-3', looked = new Set<string>();
let pairFailed = false;

/**
 * Once on each device: bottles saved when only one label behind was looked for may have two. What they have stays
 * otherwise. One bottle at a time, so that new ones go first; false when none is left.
 */
async function findPair(store: CollectionStore, onReady: () => Promise<void>) {
  try { if (localStorage.getItem(PAIRS)) return false; } catch { return false; }
  const one = (await store.snapshot()).bottles.map(({ bottle }) => bottle).find(({ id, labels, backRead, appearance }) =>
    !looked.has(id) && labels?.back && backRead === labels.back.id && appearance?.backLabel && (appearance.backLabel.outline?.length ?? 0) < 2);
  if (!one) {
    if (!pairFailed) try { localStorage.setItem(PAIRS, '1'); } catch { /* Looked for again next time. */ }
    return false;
  }
  looked.add(one.id);
  const back = one.labels!.back!, key = `pair-${back.id}`, label = (await patiently(key, () => backOf(back, one.appearance)))?.value;
  forgetCount(key);
  if ((label?.outline?.length ?? 0) > 1) {
    // What could not be saved is looked for again the next time that the app opens.
    try { await store.setBackLabel(one, label); } catch { pairFailed = true; return true; }
    await onReady();
  }
  return true;
}

const FRESH = 'bottlearium-looks-2', BEFORE = '2027-01-02';
/** Once on each device: old outlines and corks, and another chance for fronts missed by the edge reader. */
async function readAfresh(store: CollectionStore, onReady: () => Promise<void>) {
  let done: string[];
  try { done = JSON.parse(localStorage.getItem(FRESH) ?? '[]'); } catch { return false; }
  const mark = ({ id, appearance }: Bottle) => appearance?.label ? id : `front-${id}`;
  const one = (await store.snapshot()).bottles.map(({ bottle }) => bottle).find(b =>
    b.addedAt < BEFORE && b.appearance && (b.photo || (!b.appearance.label && b.labels?.front)) && !done.includes(mark(b)));
  if (!one) return false;
  const photos = { front: one.labels?.front, whole: one.photo }, key = `fresh-${keyOf(photos)}`, had = one.appearance!;
  const look = (await patiently(key, () => lookOf(photos)))?.value;
  forgetCount(key);
  if (look && (had.label ? look.profile && look.label : look.label || look.glass || look.profile)) {
    await store.setAppearance(one, had.label ? { ...look, ...(had.backLabel && { backLabel: had.backLabel }) } : { ...had, ...look });
    await onReady();
  }
  localStorage.setItem(FRESH, JSON.stringify([...new Set([...done, one.id, mark(one)])]));
  return true;
}

let filling = false;

/** A scan can be saved before either label is ready. Finish that bottle before sending its invitations. */
export async function finishSharedLook(store: CollectionStore, memoryId: string) {
  const { bottles, memories } = await store.snapshot();
  const id = memories.find((memory) => memory.id === memoryId)?.bottleId;
  const view = bottles.find(({ bottle }) => bottle.id === id);
  if (!view) return;
  const { bottle } = view;
  let look = bottle.appearance;
  if (isBeingRead(view)) {
    look = await lookOf({ front: bottle.labels?.front, whole: bottle.photo });
    await store.setAppearance(bottle, look);
  }
  const back = bottle.labels?.back;
  if (back && lacksBack({ ...view, bottle: { ...bottle, appearance: look } })) {
    await store.setBackLabel(bottle, await backOf(back, look));
  }
}

/** Reads the saved bottles that still lack their look, one by one, and tells when each is ready. Labels behind come last. */
export async function fillLooks(store: CollectionStore, onReady: () => Promise<void>) {
  if (filling) return;
  filling = true;
  try {
    await lookAgain(store);
    for (;;) {
      const { bottles } = await store.snapshot(), plain = bottles.find(isBeingRead)?.bottle;
      const next = plain ?? bottles.find(lacksBack)?.bottle;
      if (!next) {
        if (await readAfresh(store, onReady) || await findPair(store, onReady)) continue;
        return;
      }
      const photos = { front: next.labels?.front, whole: next.photo }, back = next.labels?.back;
      const key = plain ? keyOf(photos) : `back-${back!.id}`;
      if (plain) await store.setAppearance(next, (await patiently(key, () => lookOf(photos)))?.value ?? {});
      else {
        const read = await patiently(key, () => backOf(back!, next.appearance));
        if (!read) keepFailed({ ...failedBacks(), [next.id]: Date.now() });
        await store.setBackLabel(next, read?.value);
      }
      forgetCount(key);
      await onReady();
    }
  } catch (error) {
    if (!(error instanceof DownloadError)) throw error;
  } finally { filling = false; }
}
