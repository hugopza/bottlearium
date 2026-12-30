import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { openCollection } from './storage.ts';
import type { CollectionStore } from './storage.ts';
import { BottleForm, MemoryForm } from './forms.tsx';
import { BottleDetails, Cellar, Home, MemoryDetails, MemoryList, Profile } from './pages.tsx';
import type { Collection } from './pages.tsx';
import { BackLink, Icon } from './ui.tsx';
import './styles.css';

const navigation = [
  { route: 'inici', label: 'Inici', icon: 'home' },
  { route: 'vinoteca', label: 'Vinoteca', icon: 'cellar' },
  { route: 'escaneja', label: 'Escaneja', icon: 'scan' },
  { route: 'perfil', label: 'Perfil', icon: 'profile' },
] as const;

function Missing() {
  return <section><h1>Pàgina no trobada</h1><a className="button primary" href="#/inici">Torna a l’inici</a></section>;
}

function Page({ path, data, store, refresh }: {
  path: string; data: Collection; store: CollectionStore; refresh: () => Promise<void>;
}) {
  const [section, id, action, step] = path.split('/');
  if (section === 'inici' && !id) return <Home {...data} />;
  if (section === 'vinoteca' && ((!id || id === 'llista') && !action || id === 'ampolla' && action && !step)) {
    return <Cellar bottles={data.bottles} show3D={id !== 'llista'} initialBottleId={action} />;
  }
  if (section === 'escaneja' && !id) return <BottleForm collection={data} store={store} refresh={refresh} />;
  if (section === 'perfil' && !id) return <Profile {...data} />;
  if (section === 'perfil' && id === 'records' && !action) return <section className="narrow">
    <BackLink href="#/perfil">Perfil</BackLink><h1>Records</h1><MemoryList {...data} />
  </section>;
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

function getPath() {
  return location.hash.replace(/^#\/?/, '').replace(/\/$/, '') || 'inici';
}

function App() {
  const [path, setPath] = useState(getPath);
  const [store, setStore] = useState<CollectionStore>();
  const [data, setData] = useState<Collection>();
  const [failed, setFailed] = useState(false);
  const main = useRef<HTMLElement>(null);

  useEffect(() => {
    let active = true;
    let opened: CollectionStore | undefined;
    async function load() {
      try {
        opened = await openCollection();
        if (!active) { opened.close(); return; }
        const collection = await opened.snapshot();
        if (active) { setStore(opened); setData(collection); }
      } catch {
        if (active) setFailed(true);
      }
    }
    void load();
    return () => { active = false; opened?.close(); };
  }, []);

  useEffect(() => {
    function onRoute() {
      setPath(getPath());
      window.scrollTo(0, 0);
      main.current?.focus({ preventScroll: true });
    }
    window.addEventListener('hashchange', onRoute);
    return () => window.removeEventListener('hashchange', onRoute);
  }, []);

  const section = path.split('/')[0];
  const current = section === 'ampolla' ? 'vinoteca' : section === 'record' ? 'perfil' : section;
  return <>
    <header className="site-header"><div className="header-inner">
      <a className="wordmark" href="#/inici"><Icon name="bottle" size={27} />Bottlearium</a>
    </div></header>
    <nav className="site-nav" aria-label="Navegació principal"><div className="nav-inner">
      {navigation.map(({ route, label, icon }) => <a key={route} href={`#/${route}`}
        aria-current={current === route ? (path === route ? 'page' : 'location') : undefined}><Icon name={icon} /><span>{label}</span></a>)}
    </div></nav>
    <main ref={main} tabIndex={-1} className={`main section-${current}`}>
      {failed ? <p role="alert">No s’ha pogut obrir el magatzem local. Recarrega la pàgina per tornar-ho a provar.</p>
        : data && store ? <Page path={path} data={data} store={store} refresh={async () => setData(await store.snapshot())} />
        : <p role="status">Carregant Bottlearium…</p>}
    </main>
  </>;
}

createRoot(document.getElementById('root')!).render(<App />);
