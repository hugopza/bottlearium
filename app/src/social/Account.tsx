import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { audienceLabels } from '../forms.tsx';
import { bottleName, displayDate, projectMemory } from '../model.ts';
import type { BottleView, Memory, Sharing } from '../model.ts';
import { BackLink, ConfirmDialog, Icon } from '../ui.tsx';
import type { PersonRef, SocialApi } from './api.ts';
import type { AccountPart } from './context.ts';
import { failure, useSession } from './context.ts';
import { HandleTakenError } from './errors.ts';
import { leavingKey, leavingNotes, removeLeft } from './leaving.ts';
import { goBack } from './nav.ts';
import { Avatar, Empty, PageHead, Status } from './parts.tsx';
import { refreshQueries, useQuery } from './query.ts';
import { browserSession, SessionError } from './session.ts';
import type { Problem } from './session.ts';
import { cleanHandle, isId, storedPerson } from './supabase.ts';
import { bringTo, keepAll, openBase, sharedIn } from './sync.ts';
import type { Base } from './sync.ts';
import { plural } from './words.ts';
import './account.css';

// Signing in and everything about the account. main.tsx only loads this file when a server is configured.

const session = browserSession();
const leaving = leavingNotes();
const offlineText = 'No hi ha connexió. Torna-ho a provar quan en tinguis.';
const problemOf = (error: unknown): Problem => error instanceof SessionError ? error.problem : 'unknown';
const bottlesText = (count: number) => plural(count, { one: 'ampolla', many: 'ampolles' });
const memoriesText = (count: number) => plural(count, { one: 'record', many: 'records' });

/** The collection of nobody, only while it is needed. */
async function withGuest<T>(work: (guest: Base) => Promise<T>) {
  const guest = await openBase(null);
  try { return await work(guest); } finally { guest.close(); }
}

type Waiting = { bottles: number; memories: number; shared: { memory: Memory; sharing: Sharing; view: BottleView; photos: number }[] };
/** What there is in the collection of nobody that this one does not have yet. The examples do not count. */
const waitingFor = (target?: Base) => withGuest(async (guest): Promise<Waiting | undefined> => {
  const [{ bottles, memories }, copies, shared, originals] = await Promise.all([
    guest.read(), target ? guest.copies(target.name) : [], sharedIn(guest, target), guest.originals(),
  ]);
  const copied = new Set(copies.flatMap(({ id, done }) => done ? [id] : []));
  const own = [...memories.values()].filter(({ id }) => isId(id));
  const count = {
    bottles: [...bottles.keys()].filter((id) => !copied.has(id) && (isId(id) || own.some(({ bottleId }) => bottleId === id))).length,
    memories: own.filter(({ id }) => !copied.has(id)).length,
  };
  return count.bottles || count.memories ? { ...count, shared: shared.flatMap(({ memory, sharing }) => {
    const view = bottles.get(memory.bottleId);
    // The originals of the bottles are never published.
    return view ? [{ memory, sharing, view, photos: memory.photos.filter(({ id }) => !originals.has(id)).length }] : [];
  }).sort((a, b) => b.memory.date.localeCompare(a.memory.date)) } : undefined;
});

/** Syncs on opening, after each change and on coming back to the app or to the connection. */
function keepSynced(base: Base) {
  let running: Promise<boolean> | undefined, again = false, missed = false, held = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let refresh: (() => Promise<void>) | undefined;
  async function show() { if (refresh) await refresh(); else missed = true; }
  async function run() {
    try {
      do {
        again = false;
        const sent = await base.pending();
        const { changed } = await session.sync(base);
        if (changed) await show();
        else if (sent) refreshQueries();
      } while (again);
      return true;
    } catch { return false; } // What is left stays noted for the next time.
  }
  /** Whether it could be done. */
  function now(): Promise<boolean> {
    if (held) return running ?? Promise.resolve(false);
    if (running) again = true;
    else running = run().finally(() => { running = undefined; });
    return running;
  }
  function soon() {
    clearTimeout(timer);
    timer = setTimeout(now, 700);
  }
  function wake() {
    if (document.visibilityState === 'hidden') return;
    if (session.getState().status === 'offline') void session.start();
    else soon();
  }
  const forget = base.onChange(soon);
  window.addEventListener('online', wake);
  document.addEventListener('visibilitychange', wake);
  return {
    now, show,
    /** Nothing more is sent, and what was being sent has ended. */
    async hold() { held = true; again = false; await running; },
    resume() { held = false; },
    watch(listener: () => Promise<void>) {
      refresh = listener;
      if (missed) { missed = false; void listener().catch(() => {}); }
      return () => { if (refresh === listener) refresh = undefined; };
    },
    stop() {
      forget();
      clearTimeout(timer);
      window.removeEventListener('online', wake);
      document.removeEventListener('visibilitychange', wake);
    },
  };
}
type Sync = ReturnType<typeof keepSynced>;

/** The network of the person on the screen. Their favourites go through their collection, like the rest of it. */
function networkOf(base: Base): SocialApi {
  const ask = (name: string) => async (...values: unknown[]) => {
    try { return await session.ask((api) => (api[name as keyof SocialApi] as (...values: unknown[]) => Promise<unknown>)(...values)); }
    catch (error) { throw problemOf(error) === 'handleTaken' ? new HandleTakenError() : error; }
  };
  const own: Partial<SocialApi> = {
    // As many bottles as in their own list, also those yet to be sent.
    async me() {
      const [person, { bottles }] = await Promise.all([ask('me')() as ReturnType<SocialApi['me']>, base.read()]);
      return { ...person, bottles: bottles.size };
    },
    setFavorites: (bottles) => base.store.setFavorites(bottles),
    async updateMe(changes) {
      const person = await ask('updateMe')(changes) as Awaited<ReturnType<SocialApi['updateMe']>>;
      session.setPerson(person);
      return person;
    },
  };
  return new Proxy(own, { get: (target, name) => target[name as keyof SocialApi] ?? ask(String(name)) }) as SocialApi;
}

const laterKey = (base: Base) => `bottlearium-later-${base.person}`;

/** Finishes on this device what is left of deleted accounts. */
async function finishLeaving() {
  // Closed right after the server answered.
  if (leaving.deleted().includes(storedPerson() ?? '')) await session.signOut().catch(() => {});
  await removeLeft(leaving);
}

/** Decides whose collection is open, if anybody's, and gives it to the app. */
export default function AccountGate({ children }: { children: (account: AccountPart) => ReactNode }) {
  const state = useSyncExternalStore(session.subscribe, session.getState);
  const [guest, setGuest] = useState(false);
  const who = session.person() ?? (guest ? 'guest' : null);
  const [opened, setOpened] = useState<{ base: Base; sync?: Sync; waiting?: Waiting }>();
  const [failed, setFailed] = useState(false);
  const last = useRef(who);
  /** Its deletion was sent and it is not known whether it was done: until then nothing can be changed, in any tab. */
  const [asked, setAsked] = useState(false);
  const deleting = useRef(false);

  useEffect(() => { void finishLeaving().catch(() => {}).then(() => session.start()); }, []);
  useEffect(() => {
    // The account was deleted, but the answer was lost.
    const person = storedPerson();
    if (state.status !== 'newProfile' || !person || deleting.current) return;
    const note = leaving.of(person);
    if (note?.step !== 'asked') return;
    leaving.note(person, 'deleted', note.keep);
    void finishLeaving().catch(() => {});
  }, [state.status]);
  useEffect(() => {
    // Somebody else, or nobody: everything starts again, so that nothing of the last person is left on the screen or in memory.
    if (last.current && last.current !== who) {
      history.replaceState(null, '', location.pathname);
      location.reload();
      return;
    }
    last.current = who;
    if (!who) return;
    let active = true, base: Base | undefined, sync: Sync | undefined;
    async function open() {
      base = await openBase(who === 'guest' ? null : who);
      const waiting = base.person && !localStorage.getItem(laterKey(base)) ? await waitingFor(base) : undefined;
      if (!active) { base.close(); return; }
      if (base.person) sync = keepSynced(base);
      setOpened({ base, sync, waiting });
    }
    open().catch(() => { if (active) setFailed(true); });
    return () => { active = false; sync?.stop(); base?.close(); };
  }, [who]);
  useEffect(() => {
    if (!who || who === 'guest') return;
    // Read just now from the server: the account is still there.
    if (state.status === 'signedIn' && !deleting.current && leaving.of(who)?.step === 'asked') leaving.drop(who);
    const read = () => setAsked(deleting.current || leaving.of(who) !== undefined);
    const onStorage = ({ key }: StorageEvent) => { if (key === leavingKey || key === null) read(); };
    read();
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [who, state.status]);
  // On opening, and when the connection is back.
  useEffect(() => {
    if (!opened?.sync || state.status !== 'signedIn' || asked) return;
    opened.sync.resume();
    void opened.sync.now();
    refreshQueries();
  }, [opened?.sync, state.status, asked]);

  const account = useMemo<AccountPart | undefined>(() => {
    if (!opened) return undefined;
    const { base, sync } = opened;
    return {
      store: base.store, removePhotos: base.removePhotos, api: sync && networkOf(base), watch: (refresh) => sync?.watch(refresh),
      page(id) {
        if (!sync) return id === 'compte' ? <Login onGuest={() => goBack('#/perfil')} /> : undefined;
        if (id === 'compte') return <AccountPage base={base} sync={sync} />;
        if (id === 'bloquejades') return <Blocked />;
        if (id === 'porta') return <BringPage base={base} sync={sync} />;
        if (id === 'elimina') return <DeletePage base={base} sync={sync} onAsk={(keep) => {
          deleting.current = true;
          leaving.note(base.person!, 'asked', keep);
          setAsked(true);
        }} />;
      },
    };
  }, [opened]);

  if (failed) return <p className="main" role="alert">No s’ha pogut obrir el magatzem local. Recarrega la pàgina per tornar-ho a provar.</p>;
  if (who) {
    if (!opened || !account) return <Loading />;
    if (asked && opened.sync) return <Deleting base={opened.base} sync={opened.sync} own={deleting} onBack={() => setAsked(false)} />;
    if (opened.waiting) return <main className="main"><section className="narrow"><Bring base={opened.base} waiting={opened.waiting} onDone={() => {
      localStorage.setItem(laterKey(opened.base), '1');
      setOpened({ base: opened.base, sync: opened.sync });
    }} /></section></main>;
    return children(account);
  }
  if (state.status === 'loading') return <Loading />;
  if (state.status === 'newProfile') return <NewProfile />;
  return <Login problem={state.status === 'offline' ? 'offline' : state.status === 'signedOut' ? state.problem : undefined} onGuest={() => setGuest(true)} />;
}

function Loading() {
  return <p className="sr-only" role="status">Carregant Bottlearium…</p>;
}

function Logo() {
  return <svg viewBox="498 236 257 618" aria-hidden="true">
    <path fill="#f9f6ef" d="M581 246H675V268H666V368Q666 377 673 384L728 439Q745 456 745 482V822Q745 844 723 844H530Q508 844 508 822V482Q508 456 525 439L581 384Q589 377 589 368V268H581Z" />
    <path fill="#15100c" d="M532 845V565A94.500 94.500 0 0 1 721 565V845Z" />
    <path fill="#f9f6ef" d="M553 602V569A73.500 73.500 0 0 1 700 569V602ZM553 616H700V712H553ZM553 726H700V844H553Z" />
    <path fill="#15100c" d="M615.16 518H637.84V526.5H634.9V548.6Q634.9 553.7 640.5 557.95Q654.5 567.3 654.5 580.9V603H598.5V580.9Q598.5 567.3 612.5 557.95Q618.1 553.7 618.1 548.6V526.5H615.16ZM613.54 625H639.46V633.8H636.1V656.68Q636.1 661.96 642.5 666.36Q658.5 676.04 658.5 690.12V713H594.5V690.12Q594.5 676.04 610.5 666.36Q616.9 661.96 616.9 656.68V633.8H613.54ZM613.54 736H639.46V746.9H636.1V775.24Q636.1 781.78 642.5 787.23Q658.5 799.22 658.5 816.66V845H594.5V816.66Q594.5 799.22 610.5 787.23Q616.9 781.78 616.9 775.24V746.9H613.54Z" />
  </svg>;
}

function GoogleMark() {
  return <svg width="19" height="19" viewBox="0 0 48 48" aria-hidden="true">
    <path fill="#4285F4" d="M45 24.500c0-1.600-.1-2.800-.4-4H24v7.300h12c-.2 1.900-1.500 4.800-4.400 6.700l6.800 5.200C42.500 36 45 30.800 45 24.500" />
    <path fill="#34A853" d="M24 46c5.900 0 10.900-2 14.500-5.300l-6.900-5.300c-1.800 1.300-4.300 2.200-7.600 2.200-5.800 0-10.700-3.800-12.500-9.100l-7 5.500C8.100 41.100 15.400 46 24 46" />
    <path fill="#FBBC05" d="M11.500 28.500a14 14 0 0 1 0-9l-7-5.500a22 22 0 0 0 0 20z" />
    <path fill="#EA4335" d="M24 10.400c4.100 0 6.900 1.800 8.500 3.300l6.200-6C34.900 4.100 29.900 2 24 2 15.400 2 8.100 6.900 4.500 14l7 5.500C13.300 14.200 18.200 10.400 24 10.400" />
  </svg>;
}

function Login({ problem: first, onGuest }: { problem?: Problem; onGuest: () => void }) {
  const [problem, setProblem] = useState(first);
  const [busy, setBusy] = useState(false);
  const [hasGuest, setHasGuest] = useState(false);
  useEffect(() => { setProblem(first); }, [first]);
  // Whoever already had bottles here can still reach them without an account.
  useEffect(() => { waitingFor().then((waiting) => setHasGuest(Boolean(waiting)), () => {}); }, []);
  // Back from Google with the browser's own button, the page may still be as it was left.
  useEffect(() => {
    const onShow = () => setBusy(false);
    window.addEventListener('pageshow', onShow);
    return () => window.removeEventListener('pageshow', onShow);
  }, []);
  async function enter() {
    setBusy(true);
    setProblem(undefined);
    try { await session.withGoogle(); } catch (error) { setProblem(problemOf(error)); setBusy(false); }
  }
  return <main className="login"><div>
    <Logo />
    <h1>Bottlearium</h1>
    <p>Les teves ampolles i els seus records</p>
    {problem && <p role="alert">{problem === 'offline' ? offlineText : 'No s’ha pogut entrar amb Google. Torna-ho a provar.'}</p>}
    <button type="button" className="login-button" disabled={busy} onClick={() => void enter()}><GoogleMark />Continua amb Google</button>
    {hasGuest && <button type="button" className="login-guest" onClick={onGuest}>Mostra les ampolles d’aquest dispositiu</button>}
  </div></main>;
}

const suggestHandle = (name: string) => name.normalize('NFD').toLowerCase().replace(/[^a-z0-9_.]/g, '').slice(0, 30);

function NewProfile() {
  const [name, setName] = useState('');
  const [typed, setTyped] = useState<string>();
  const [checked, setChecked] = useState<{ handle: string; result: 'free' | 'taken' | 'invalid' }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const handle = cleanHandle(typed ?? suggestHandle(name));
  const result = checked?.handle === handle ? checked.result : undefined;

  useEffect(() => {
    if (handle.length < 3) return;
    let active = true;
    const timer = setTimeout(() => session.checkHandle(handle).then((result) => { if (active) setChecked({ handle, result }); }, () => {}), 350);
    return () => { active = false; clearTimeout(timer); };
  }, [handle]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try { await session.createProfile(name, handle); } catch (failed) {
      const problem = problemOf(failed);
      if (problem === 'handleTaken') setChecked({ handle, result: 'taken' });
      setError(problem === 'badName' ? 'Escriu un nom.' : problem === 'handleTaken' ? 'Aquest àlies ja el fa servir algú altre.'
        : problem === 'badHandle' ? 'L’àlies ha de tenir entre 3 i 30 lletres sense accents, xifres, punts o guions baixos.'
        : problem === 'offline' ? offlineText : failure);
      setBusy(false);
    }
  }

  return <main className="new-profile">
    <button type="button" className="back-link" aria-label="Torna" onClick={() => session.signOut().catch(() => setError(failure))}><Icon name="back" /></button>
    <form className="editor" onSubmit={submit}>
      <h1>Com et dius?</h1>
      <p>Així et trobaran els altres.</p>
      <Avatar person={{ id: '', name, handle }} size={92} />
      <label>Nom <input required maxLength={50} value={name} autoComplete="name" onChange={(event) => setName(event.target.value)} /></label>
      <label>Àlies <span className="alias-field"><span aria-hidden="true">@</span>
        <input required maxLength={30} value={typed ?? suggestHandle(name)} autoCapitalize="none" autoComplete="off" spellCheck={false}
          onChange={(event) => setTyped(event.target.value.replace(/^@/, ''))} />
        <output className={result}>{result === 'free' ? 'Disponible' : result === 'taken' ? 'Ocupat' : ''}</output></span></label>
      {error && <p role="alert">{error}</p>}
      <button className="button primary wide" disabled={busy}>Obre el meu celler</button>
    </form>
  </main>;
}

/** Copies what is on this device to the account. Nothing is shared unless it is ticked here. */
function Bring({ base, waiting, onDone }: { base: Base; waiting: Waiting; onDone: () => void }) {
  const [chosen, setChosen] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [left, setLeft] = useState(0);
  const { shared } = waiting;
  const what = [waiting.bottles && bottlesText(waiting.bottles), waiting.memories && memoriesText(waiting.memories)].filter(Boolean).join(' i ');

  async function bring() {
    setBusy(true);
    setError('');
    try {
      const unchanged = await withGuest((guest) => bringTo(base, guest, chosen));
      if (unchanged.length) setLeft(unchanged.length); else onDone();
    } catch { setError('No s’ha pogut copiar. Torna-ho a provar.'); }
    finally { setBusy(false); }
  }

  if (left) return <><h1>Còpia feta</h1>
    <p>{left === 1 ? 'Una ampolla o un record havia canviat als dos llocs i s’ha' : `${left} ampolles o records havien canviat als dos llocs i s’han`} deixat com ja {left === 1 ? 'era' : 'eren'} al compte.</p>
    <p className="actions"><button type="button" className="button primary wide" onClick={onDone}>Continua</button></p></>;
  return <div className="bring">
    <h1>Porta les teves ampolles</h1>
    <p>En aquest dispositiu hi ha {what}. Se’n farà una còpia al teu compte. Aquí no s’esborra res.</p>
    {shared.length > 0 && <fieldset disabled={busy}>
      <legend>Què vols publicar?</legend>
      <p className="muted">Ho havies compartit només en aquest navegador. Marca el que vols que vegin altres persones; la resta serà privada.</p>
      <ul>{shared.map(({ memory, sharing, view, photos }) => {
        const { location, comment } = projectMemory(memory, sharing.precision);
        return <li key={memory.id}><label><input type="checkbox" checked={chosen.includes(memory.id)}
          onChange={({ target }) => setChosen((ids) => target.checked ? [...ids, memory.id] : ids.filter((id) => id !== memory.id))} />
          <span><strong>{memory.title || bottleName(view)}</strong>
            <small>{[audienceLabels[sharing.audience], displayDate(memory.date), location, photos && plural(photos, { one: 'foto', many: 'fotos' }), memory.rating && `${memory.rating} / 5`].filter(Boolean).join(' · ')}</small>
            {memory.title && <small>{bottleName(view)}</small>}
            {comment && <small className="comment">{comment}</small>}</span></label></li>;
      })}</ul>
    </fieldset>}
    {error && <p role="alert">{error}</p>}
    <button type="button" className="button primary wide" disabled={busy} onClick={() => void bring()}>
      {busy ? 'Copiant…' : chosen.length ? `Copia-ho tot i publica ${memoriesText(chosen.length)}` : 'Copia-ho al meu compte'}</button>
    <button type="button" className="button secondary wide" disabled={busy} onClick={onDone}>Ara no</button>
  </div>;
}

function BringPage({ base, sync }: { base: Base; sync: Sync }) {
  const [waiting, setWaiting] = useState<Waiting | null>();
  useEffect(() => { waitingFor(base).then((found) => setWaiting(found ?? null), () => setWaiting(null)); }, [base]);
  if (waiting === undefined) return <Loading />;
  return <section className="narrow"><BackLink href="#/perfil/compte" />
    {waiting ? <Bring base={base} waiting={waiting} onDone={() => { void sync.show(); goBack('#/perfil/compte'); }} />
      : <Empty title="Ja ho tens tot al compte" />}</section>;
}

function AccountPage({ base, sync }: { base: Base; sync: Sync }) {
  const { notify } = useSession();
  const [pending, setPending] = useState<number>();
  const [waiting, setWaiting] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    const read = () => base.pending().then((count) => { if (active) setPending(count); }, () => {});
    void sync.now().then(read);
    waitingFor(base).then((found) => { if (active) setWaiting(Boolean(found)); }, () => {});
    const forget = base.onChange(() => void read());
    return () => { active = false; forget(); };
  }, [base, sync]);

  async function leave() {
    try { await session.signOut(); } catch { notify(failure); }
  }
  async function askToLeave() {
    setBusy(true);
    await sync.now();
    const count = await base.pending().catch(() => 0);
    setPending(count);
    if (count) setLeaving(true); else await leave();
    setBusy(false);
  }
  return <section className="narrow account">
    <PageHead title="Compte" back="#/perfil/edita" />
    <p className="muted" role="status">{pending === undefined ? '' : pending ? pendingText(pending) : 'Tot està desat al teu compte.'}</p>
    <ul>
      {waiting && <li><a href="#/perfil/porta">Porta les ampolles d’aquest dispositiu<Icon name="arrow" size={17} /></a></li>}
      <li><a href="#/perfil/bloquejades">Persones bloquejades<Icon name="arrow" size={17} /></a></li>
      <li><button type="button" disabled={busy} onClick={() => void askToLeave()}>Surt del compte</button></li>
      <li><a className="delete" href="#/perfil/elimina">Elimina el compte<Icon name="arrow" size={17} /></a></li>
    </ul>
    {leaving && <ConfirmDialog label="Surt" question={`${pendingText(pending ?? 0)} ${pending === 1 ? 'Es quedarà' : 'Es quedaran'} en aquest dispositiu fins que hi tornis a entrar.`}
      onConfirm={() => void leave()} onClose={() => setLeaving(false)} />}
  </section>;
}
const pendingText = (count: number) => count === 1 ? 'Hi ha 1 canvi que encara no és al compte.' : `Hi ha ${count} canvis que encara no són al compte.`;

function Blocked() {
  const { api, notify } = useSession();
  const { value, ...status } = useQuery('blocked', () => api.blocked());
  async function unblock({ id }: PersonRef) {
    try { await api.unblock(id); refreshQueries(); } catch { notify(failure); }
  }
  return <section className="narrow">
    <PageHead title="Persones bloquejades" back="#/perfil/compte" />
    <Status {...status} />
    <ul className="people">{value?.map((person) => <li className="person-row blocked" key={person.id}>
      <Avatar person={person} size={46} />
      <span className="person-copy"><strong>{person.name}</strong><small>@{person.handle}</small></span>
      <button type="button" className="button secondary small" aria-label={`Desbloqueja ${person.name}`} onClick={() => void unblock(person)}>Desbloqueja</button>
    </li>)}</ul>
    {value && !value.length && <Empty title="No has bloquejat ningú" />}
  </section>;
}

/** Sends the deletion. The rest of the app is closed until the server answers, so that nothing is written that would be lost. */
function Deleting({ base, sync, own, onBack }: { base: Base; sync: Sync; own: { current: boolean }; onBack: () => void }) {
  const person = base.person!;
  // Another tab is sending it, or the app was opened again without a connection: then it is only sent if the person says so.
  const [busy, setBusy] = useState(own.current || session.getState().status === 'signedIn');
  const [problem, setProblem] = useState<Problem | undefined>(busy ? undefined : 'offline');
  async function send() {
    own.current = true;
    setBusy(true);
    setProblem(undefined);
    const keep = leaving.of(person)?.keep ?? true;
    try {
      leaving.note(person, 'asked', keep);
      await sync.hold();
      if (session.getState().status === 'offline') await session.start();
      const { status } = session.getState();
      if (status === 'offline') throw new SessionError('offline');
      if (status === 'newProfile') {
        leaving.note(person, 'deleted', keep);
        await session.signOut();
        return;
      }
      await session.deleteAccount(() => {
        leaving.note(person, 'deleted', keep);
        localStorage.removeItem(laterKey(base));
      });
    } catch (failed) { setProblem(problemOf(failed)); setBusy(false); }
  }
  useEffect(() => { if (own.current) void send(); }, []);
  /** Only with an answer from the server that the account is still there. */
  async function back() {
    setBusy(true);
    await session.start();
    if (session.getState().status === 'signedIn') {
      own.current = false;
      leaving.drop(person);
      onBack();
    } else { setProblem('offline'); setBusy(false); }
  }
  return <main className="main"><section className="narrow account">
    <div className="page-head"><button type="button" className="back-link" aria-label="Torna" disabled={busy} onClick={() => void back()}><Icon name="back" /></button>
      <div><h1>Elimina el compte</h1></div></div>
    {busy ? <p role="status">Eliminant…</p> : <>
      <p role="alert">{problem === 'offline' ? offlineText : 'No s’ha pogut eliminar el compte. Torna-ho a provar.'}</p>
      <button type="button" className="button danger wide" onClick={() => void send()}>Torna-ho a provar</button></>}
  </section></main>;
}

function DeletePage({ base, sync, onAsk }: { base: Base; sync: Sync; onAsk: (keep: boolean) => void }) {
  const [keep, setKeep] = useState(true);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function remove() {
    setBusy(true);
    setError('');
    try {
      if (keep) {
        // First, what only the account has. If it is already gone, what there is here.
        const elsewhere = await session.bringAll(base).catch((failed) => { if (problemOf(failed) === 'noProfile') return []; throw failed; });
        await withGuest((guest) => keepAll(guest, base, elsewhere));
      }
      onAsk(keep);
    } catch (failed) {
      setError(problemOf(failed) === 'offline' ? offlineText : 'No s’ha pogut eliminar el compte. Torna-ho a provar.');
      setBusy(false);
    }
  }
  return <section className="narrow account">
    <PageHead title="Elimina el compte" back="#/perfil/compte" />
    <p>S’esborraran per sempre el teu perfil, les ampolles, els records, les fotos i tot el que has publicat.</p>
    <label className="switch"><input type="checkbox" role="switch" checked={keep} disabled={busy} onChange={(event) => setKeep(event.target.checked)} /> Conserva una còpia de la col·lecció en aquest dispositiu</label>
    {error && <p role="alert">{error}</p>}
    <button type="button" className="button danger wide" disabled={busy} onClick={() => setAsking(true)}>{busy ? 'Eliminant…' : 'Elimina el compte'}</button>
    {asking && <ConfirmDialog label="Elimina" question={`Vols eliminar el compte per sempre? ${keep ? 'La còpia d’aquest dispositiu es conservarà.' : 'No conservaràs cap còpia de la col·lecció.'}`}
      onConfirm={() => void remove()} onClose={() => setAsking(false)} />}
  </section>;
}
