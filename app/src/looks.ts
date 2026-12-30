// Reads in the background how the photographed bottles look: for the open form, and for the saved bottles that lack it.
import { useEffect, useState } from 'react';
import { DownloadError, readAppearance } from './appearance/index.ts';
import { isBeingRead } from './bottleLook.ts';
import type { Appearance, Bottle } from './model.ts';
import type { ScanPhotos } from './photos.ts';
import type { CollectionStore } from './storage.ts';

type Job = { result: Promise<Appearance>; wanted: number; dropped: AbortController };

const jobs = new Map<string, Job>(), reading = new Set<AbortController>();
let holds = 0, resume: (() => void)[] = [];

/** Stops the work while the camera or the label reader needs the device. Returns the function that lets it go on. */
export function holdLooks() {
  let held = true;
  holds++;
  for (const controller of reading) controller.abort();
  return () => {
    if (!held) return;
    held = false;
    if (!--holds) for (const go of resume.splice(0)) go();
  };
}

const keyOf = ({ front, whole }: ScanPhotos) => `${front?.id ?? ''}|${whole?.id ?? ''}`;

async function work({ front, whole }: ScanPhotos, dropped: AbortSignal) {
  for (;;) {
    if (holds) await new Promise<void>((go) => resume.push(go));
    dropped.throwIfAborted();
    const controller = new AbortController(), drop = () => controller.abort();
    reading.add(controller);
    dropped.addEventListener('abort', drop);
    try { return await readAppearance({ front: front?.blob, whole: whole?.blob }, controller.signal); }
    catch (error) { if (dropped.aborted || !controller.signal.aborted) throw error; }
    finally { reading.delete(controller); dropped.removeEventListener('abort', drop); }
  }
}

/** The form and the list may ask for the same photos: they are read once. The work ends when nobody wants it. */
function lookOf(photos: ScanPhotos, signal?: AbortSignal): Promise<Appearance> {
  const key = keyOf(photos);
  let job = jobs.get(key);
  if (!job) {
    const dropped = new AbortController(), result = work(photos, dropped.signal);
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
  return own.result;
}

/** How the bottle of the form looks. `undefined` while it is being read, or without photos. */
export function useLook(photos: ScanPhotos, active: boolean, known?: Bottle): Appearance | undefined {
  const key = keyOf(photos);
  const [look, setLook] = useState<{ key: string; appearance: Appearance } | undefined>(() =>
    known?.appearance && { key, appearance: known.appearance });
  const missing = look?.key !== key && Boolean(photos.front ?? photos.whole);
  useEffect(() => {
    if (!active || !missing) return;
    const abort = new AbortController();
    lookOf(photos, abort.signal).then((appearance) => { if (!abort.signal.aborted) setLook({ key, appearance }); }, () => {});
    // A moment later: the list goes on with it when the bottle has just been saved.
    return () => { setTimeout(() => abort.abort(), 1000); };
  }, [active, key, missing]);
  return look?.key === key ? look.appearance : undefined;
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

let filling = false;

/** Reads the saved bottles that still lack their look, one by one, and tells when each is ready. */
export async function fillLooks(store: CollectionStore, onReady: () => Promise<void>) {
  if (filling) return;
  filling = true;
  try {
    for (;;) {
      const next = (await store.snapshot()).bottles.find(isBeingRead)?.bottle;
      if (!next) return;
      const photos = { front: next.labels?.front, whole: next.photo }, key = keyOf(photos);
      let appearance: Appearance | undefined;
      // Leaving the page is not a failure.
      const leave = () => count(key, -1);
      addEventListener('pagehide', leave);
      let failures = 0;
      while (!appearance) {
        if (count(key, 1) > TRIES || failures >= TRIES) appearance = {};
        else {
          try { appearance = await lookOf(photos); }
          catch (error) {
            if (error instanceof DownloadError) { count(key, -1); removeEventListener('pagehide', leave); return; }
            failures++;
          }
        }
      }
      removeEventListener('pagehide', leave);
      await store.setAppearance(next, appearance);
      forgetCount(key);
      await onReady();
    }
  } finally { filling = false; }
}
