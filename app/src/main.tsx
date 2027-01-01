import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { openCollection } from './storage.ts';
import type { CollectionStore } from './storage.ts';
import { BottleForm, MemoryForm } from './forms.tsx';
import { fillLooks } from './looks.ts';
import { BottleDetails, Cellar, MemoryDetails, PersonCellar } from './pages.tsx';
import type { Collection } from './pages.tsx';
import { Icon } from './ui.tsx';
import { failure, SessionContext, useSession } from './social/context.ts';
import type { AccountPart, Session } from './social/context.ts';
import { Feed, PostPage, SavedPosts } from './social/Feed.tsx';
import { LocalSocial } from './social/local.ts';
import { savedScroll, startNavigation, usePath } from './social/nav.ts';
import { ActivityPage, Bell } from './social/Activity.tsx';
import { EditProfile, OrderFavorites, PeopleList, PersonBottle, PersonPage } from './social/Profile.tsx';
import { refreshQueries } from './social/query.ts';
import { PlacePage, Search } from './social/Search.tsx';
import './styles.css';
import './social/social.css';

/** Without a server configured, nothing about accounts is loaded and everything stays in this browser. */
const AccountGate = import.meta.env.VITE_SUPABASE_URL && import.meta.env.VITE_SUPABASE_ANON_KEY
  ? lazy(() => import('./social/Account.tsx').catch(() => ({ default: () => <p className="main" role="alert">No s’ha pogut carregar. Torna-ho a provar d’aquí a una estona.</p> })))
  : undefined;

const navigation = [
  { route: 'inici', label: 'Inici', icon: 'home' },
  { route: 'vinoteca', label: 'Celler', icon: 'cellar' },
  { route: 'escaneja', label: 'Escaneja', icon: 'scan' },
  { route: 'perfil', label: 'Perfil', icon: 'profile' },
] as const;

function Missing() {
  return <section><h1>Pàgina no trobada</h1><a className="button primary" href="#/inici">Torna a l’inici</a></section>;
}

function decode(value: string) {
  try { return decodeURIComponent(value); } catch { return value; }
}

function Page({ path, data, store, refresh }: {
  path: string; data: Collection; store: CollectionStore; refresh: () => Promise<void>;
}) {
  const { account } = useSession();
  const [section, id, action, step, more] = path.split('/').map(decode);
  if (section === 'persona' && action === 'vinoteca' && step === '3d') return <PersonCellar key={path} handle={id} show3D initialBottleId={more} />;
  if (more !== undefined) return <Missing />;
  if (section === 'inici' && !id) return <Feed />;
  if (section === 'avisos' && !id) return <ActivityPage />;
  if (section === 'publicacio' && id && !action) return <PostPage key={id} id={id} />;
  if (section === 'cerca' && id === 'llocs' && action && !step) return <PlacePage name={action} />;
  if (section === 'cerca' && (!id || id === 'ampolles' || id === 'llocs') && !action) return <Search tab={id} />;
  if (section === 'vinoteca' && (!id || id === '3d') && !step) {
    return <Cellar key={action} bottles={data.bottles} show3D={id === '3d'} initialBottleId={action} />;
  }
  if (section === 'escaneja' && !id) return <BottleForm collection={data} store={store} refresh={refresh} />;
  if (section === 'perfil' && !action) {
    if (!id) return <PersonPage />;
    if (id === 'edita') return <EditProfile />;
    if (id === 'desats') return <SavedPosts />;
    if (id === 'preferides') return <OrderFavorites />;
    if (id === 'sollicituds') return <ActivityPage />;
    const page = account?.page(id);
    if (page) return page;
  }
  if (section === 'persona' && id) {
    if (!action) return <PersonPage key={id} handle={id} />;
    if (action === 'tastadors' && !step) return <PeopleList key={path} handle={id} list="followers" />;
    if (action === 'cellers' && !step) return <PeopleList key={path} handle={id} list="following" />;
    if (action === 'vinoteca' && !step) return <PersonCellar key={path} handle={id} show3D={false} />;
    if (action === 'ampolla' && step) return <PersonBottle key={path} handle={id} id={step} />;
  }
  if (section === 'ampolla') {
    const bottleId = data.aliases.get(id) ?? id;
    const view = data.bottles.find(({ bottle }) => bottle.id === bottleId);
    if (!view) return <Missing />;
    if (action === 'edita' && !step) return <BottleForm key={path} existing={view} store={store} refresh={refresh} />;
    if (action === 'record' && step === 'nou') return <MemoryForm key={path} view={view} store={store} refresh={refresh} />;
    if (!action) return <BottleDetails key={path} view={view} memories={data.memories.filter((memory) => memory.bottleId === bottleId)}
      store={store} refresh={refresh} />;
  }
  if (section === 'record' && (!action || action === 'edita') && !step) {
    const memory = data.memories.find((entry) => entry.id === id);
    const view = data.bottles.find(({ bottle }) => bottle.id === memory?.bottleId);
    if (!view || !memory) return <Missing />;
    const publication = data.publications.find((entry) => entry.memoryId === memory.id);
    if (action === 'edita') return <MemoryForm key={path} view={view} existing={memory} publication={publication} store={store} refresh={refresh} />;
    return <MemoryDetails key={path} view={view} memory={memory} publication={publication} store={store} refresh={refresh} />;
  }
  return <Missing />;
}

const favoritesOf = ({ bottles }: Collection) => bottles.filter(({ bottle }) => bottle.favorite !== undefined)
  .sort((a, b) => a.bottle.favorite! - b.bottle.favorite!).map(({ bottle }) => bottle.id);

function App({ account }: { account?: AccountPart }) {
  const path = usePath();
  const [store, setStore] = useState<CollectionStore>();
  const [data, setData] = useState<Collection>();
  const [favorites, showFavorites] = useState<string[]>([]);
  const [failed, setFailed] = useState(false);
  const [message, setMessage] = useState<{ text: string }>();
  const main = useRef<HTMLElement>(null);
  const saving = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => {
    let active = true;
    let opened: CollectionStore | undefined;
    async function load() {
      try {
        opened = account?.store ?? await openCollection();
        if (!active) { opened.close(); return; }
        const collection = await opened.snapshot();
        if (active) { setStore(opened); setData(collection); showFavorites(favoritesOf(collection)); }
      } catch {
        if (active) setFailed(true);
      }
    }
    void load();
    return () => { active = false; if (!account) opened?.close(); };
  }, []);

  useEffect(() => startNavigation(() => main.current?.focus({ preventScroll: true })), []);
  useLayoutEffect(() => { window.scrollTo(0, savedScroll()); }, [path]);
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(undefined), 4000);
    return () => clearTimeout(timer);
  }, [message]);

  const refresh = useCallback(async () => {
    const collection = await store!.snapshot();
    setData(collection);
    showFavorites(favoritesOf(collection));
    refreshQueries();
  }, [store]);
  // Bottles saved before their photos were read. Whatever fails is tried again the next time the app opens.
  useEffect(() => {
    if (!store || !data) return;
    const fill = () => { if (!document.hidden) void fillLooks(store, refresh).catch(() => {}); };
    fill();
    document.addEventListener('visibilitychange', fill);
    return () => document.removeEventListener('visibilitychange', fill);
  }, [store, data, refresh]);
  useEffect(() => store && account?.watch(refresh), [store, account, refresh]);
  const api = useMemo(() => store && (account?.api ?? new LocalSocial(store)), [store]);
  const session = useMemo<Session | undefined>(() => store && data && api && {
    account, api, store, collection: data, refresh, favorites,
    setFavorites(ids) {
      showFavorites(ids);
      // One after the other: the last touch is the one that stays.
      saving.current = saving.current.then(() => api.setFavorites(ids)).catch(async () => {
        setMessage({ text: failure });
        await refresh().catch(() => {});
      });
    },
    notify: (text) => setMessage({ text }),
  }, [api, store, data, refresh, favorites]);

  const section = path.split('/')[0];
  const current = section === 'ampolla' ? 'vinoteca' : section === 'record' ? 'perfil' : ['publicacio', 'cerca', 'persona', 'avisos'].includes(section) ? 'inici' : section;
  return <>
    <header className={`site-header ${path === 'inici' ? 'at-home' : ''}`}><div className="header-inner">
      <a className="wordmark" href="#/inici"><img src="/logo.svg" alt="Bottlearium" width="143" height="38" /></a>
      <div className="header-actions">
        <a className="plain-button" href="#/cerca" aria-label="Cerca"><Icon name="search" size={25} /></a>
        <Bell api={api} home={path === 'inici'} remote={Boolean(account?.api)} />
      </div>
    </div></header>
    <nav className="site-nav" aria-label="Navegació principal"><div className="nav-inner">
      {navigation.map(({ route, label, icon }) => <a key={route} href={`#/${route}`} aria-label={label}
        aria-current={current === route ? (path === route ? 'page' : 'location') : undefined}><Icon name={icon} size={26} /></a>)}
    </div></nav>
    <main ref={main} tabIndex={-1} className={`main section-${section}`}>
      {failed ? <p role="alert">No s’ha pogut obrir el magatzem local. Recarrega la pàgina per tornar-ho a provar.</p>
        : session ? <SessionContext value={session}><Page path={path} data={session.collection} store={session.store} refresh={refresh} /></SessionContext>
        : <p className="sr-only" role="status">Carregant Bottlearium…</p>}
    </main>
    <div className="toast" role="status">{message && <span key={message.text}>{message.text}</span>}</div>
  </>;
}

createRoot(document.getElementById('root')!).render(AccountGate
  ? <Suspense><AccountGate>{(account) => <App account={account} />}</AccountGate></Suspense> : <App />);
