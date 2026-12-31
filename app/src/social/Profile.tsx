import { useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { BottleImage } from '../BottleImage.tsx';
import { bottleMetadata, bottleName, displayDate } from '../model.ts';
import type { BottleView } from '../model.ts';
import { BackLink, FilePicker, Icon } from '../ui.tsx';
import type { Person, Picture } from './api.ts';
import { failure, useSession } from './context.ts';
import { HandleTakenError } from './errors.ts';
import { byMonth, monthName } from './format.ts';
import { goBack } from './nav.ts';
import { Avatar, Empty, ExampleTag, FavoriteButton, FollowButton, More, MoreMenu, PageHead, personHref, PersonRow, PictureImage, Status } from './parts.tsx';
import { PostCard } from './PostCard.tsx';
import { refreshQueries, usePages, useQuery } from './query.ts';
import { Shelf } from './Shelf.tsx';
import { meaning, plural, words } from './words.ts';

type Tile = { id: string; href: string; date: string; title: string; view: BottleView; picture?: Picture; hidden?: boolean };

/** Threes make one big photo and two small ones; what is left over fills the row. */
function rows(tiles: Tile[]) {
  const groups: Tile[][] = [];
  for (let start = 0; start < tiles.length; start += 3) groups.push(tiles.slice(start, start + 3));
  return groups;
}

export function Mosaic({ tiles }: { tiles: Tile[] }) {
  return <>{byMonth(tiles).map((month) => <section className="month" key={month[0].date.slice(0, 7)}>
    <div className="section-head"><h2>{monthName(month[0].date)}</h2><small>{plural(month.length, { one: 'record', many: 'records' })}</small></div>
    {rows(month).map((group, index) => <div key={group[0].id} className={`mosaic of-${group.length} ${index % 2 ? 'mirrored' : ''}`}>
      {group.map((tile) => <a key={tile.id} href={tile.href}
        aria-label={`${tile.title || bottleName(tile.view)}, ${displayDate(tile.date)}${tile.hidden ? ', només el veus tu' : ''}`}>
        {tile.picture ? <PictureImage picture={tile.picture} alt="" />
          : <span className="tile-bottle"><BottleImage view={tile.view} /><span>{tile.title || bottleName(tile.view)}</span></span>}
        {tile.hidden && <span className="tile-lock"><Icon name="lock" size={14} /></span>}
      </a>)}
    </div>)}
  </section>)}</>;
}

function Favorites({ person }: { person: Person }) {
  const { api, collection, favorites } = useSession();
  const own = person.relation === 'self';
  const marked = useQuery(`favorites:${person.id}`, () => api.favorites(person.id));
  const all = useQuery(`cellar:${person.id}`, () => api.cellar(person.id));
  const byId = new Map(collection.bottles.map((view) => [view.bottle.id, view]));
  const chosen = own ? favorites.flatMap((id) => byId.get(id) ?? []) : marked.value;
  const everything = own ? collection.bottles : all.value;
  if (!chosen || !everything) return <div className="shelf-section">
    <Status loaded={false} failed={marked.failed || all.failed} />
  </div>;
  const latest = [...everything].sort((a, b) => b.bottle.addedAt.localeCompare(a.bottle.addedAt)).slice(0, 12);
  const shown = chosen.length ? chosen : latest;
  const list = own ? '#/vinoteca' : personHref(person.handle, 'vinoteca');
  return <section className="shelf-section">
    <div className="section-head"><h2>{chosen.length ? 'Preferides' : 'Últimes ampolles'}</h2>
      {own && chosen.length > 1 && <a className="quiet-link" href="#/perfil/preferides">Ordena</a>}
      <a className="quiet-link" href={list}>Totes<Icon name="arrow" size={15} /></a></div>
    {shown.length ? <Shelf id={person.id} bottles={shown}
      hrefOf={({ bottle }) => own ? `#/ampolla/${bottle.id}` : personHref(person.handle, `ampolla/${bottle.id}`)} />
      : <p className="empty">{own ? 'Encara no tens cap ampolla.' : 'Encara no hi ha cap ampolla.'}</p>}
    {own && !chosen.length && shown.length > 0 && <p className="hint"><Icon name="star" size={16} /> Marca les preferides amb l’estrella i sortiran aquí.</p>}
  </section>;
}

function OwnRecords() {
  const { collection: { memories, bottles, publications } } = useSession();
  const tiles = useMemo(() => {
    const shared = new Set(publications.map(({ memoryId }) => memoryId));
    const byId = new Map(bottles.map((view) => [view.bottle.id, view]));
    return memories.flatMap((memory): Tile[] => {
      const view = byId.get(memory.bottleId);
      return view ? [{
        id: memory.id, href: `#/record/${memory.id}`, date: memory.date, title: memory.title, view, picture: memory.photos[0]?.blob, hidden: !shared.has(memory.id),
      }] : [];
    });
  }, [memories, bottles, publications]);
  return tiles.length ? <Mosaic tiles={tiles} /> : <Empty title="Encara no hi ha records"><a className="button primary" href="#/escaneja">Escaneja una ampolla</a></Empty>;
}

function SharedRecords({ person }: { person: Person }) {
  const { api } = useSession();
  const { items, more, loaded, failed } = usePages(`posts:${person.id}`, (after) => api.posts(person.id, after));
  return <>
    <Status loaded={loaded} failed={failed} />
    <Mosaic tiles={items.map((post) => ({
      id: post.id, href: `#/publicacio/${encodeURIComponent(post.id)}`, date: post.date, title: post.title, view: post.bottle, picture: post.photos[0],
    }))} />
    {loaded && !items.length && <Empty title="Encara no ha compartit res" />}
    <More load={more} />
  </>;
}

export function PersonPage({ handle }: { handle?: string }) {
  const { api } = useSession();
  const { value: person, loaded, failed } = useQuery(handle === undefined ? 'me' : `person:${handle}`,
    () => handle === undefined ? api.me() : api.person(handle));
  const requests = useQuery('requests', () => api.requests()).value ?? [];
  if (!person) return <section className="narrow"><PageHead title="Perfil" back="#/inici" /><Status loaded={loaded} failed={failed} />
    {loaded && <Empty title="Aquest perfil no està disponible" />}</section>;

  const { name, visible, relation } = person;
  const own = relation === 'self';
  const cellar = own ? '#/vinoteca/3d' : personHref(person.handle, 'vinoteca/3d');
  const who = own ? undefined : name;
  return <section className="person">
    <div className="cellar-hero">
      <img src="/cellar.webp" alt="" />
      <div className="hero-bar">
        {own ? <a className="glass-button" aria-label="Desats" href="#/perfil/desats"><Icon name="save" size={19} /></a> : <>
          <BackLink href="#/inici" className="glass-button" />
          <MoreMenu label={`Opcions de ${name}`} className="glass-button" report={{ personId: person.id }}
            block={{ person, done: () => { refreshQueries(); goBack('#/inici'); } }} />
        </>}
      </div>
      {visible && person.bottles > 0 && <a className="hero-link" href={cellar}>
        <span>{own ? 'Entra a la vinoteca' : 'Entra a la seva vinoteca'}<Icon name="arrow" size={16} /></span></a>}
    </div>
    <div className="person-head">
      <Avatar person={person} size={92} />
      <h1>{name}</h1>
      <p className="handle">@{person.handle} <ExampleTag person={person} />{person.isPrivate && <span className="private-mark"><Icon name="lock" size={13} /> Privat</span>}</p>
      {person.bio && <p className="bio">{person.bio}</p>}
      <ul className="counts">
        <li><Count href={visible ? own ? '#/vinoteca' : personHref(person.handle, 'vinoteca') : undefined}
          count={person.bottles} word={{ one: 'ampolla', many: 'ampolles' }} /></li>
        <li><Count href={visible ? personHref(person.handle, 'tastadors') : undefined} count={person.followers} word={words.followers} means={meaning.followers(who)} /></li>
        <li><Count href={visible ? personHref(person.handle, 'cellers') : undefined} count={person.following} word={words.following} means={meaning.following(who)} /></li>
      </ul>
      {own ? <a className="button secondary" href="#/perfil/edita">Edita el perfil</a> : <FollowButton person={person} />}
      {own && requests.length > 0 && <a className="notice" href="#/perfil/sollicituds">
        {plural(requests.length, { one: 'persona vol seguir-te', many: 'persones volen seguir-te' })}<Icon name="arrow" size={16} /></a>}
    </div>
    {visible ? <><Favorites person={person} />{own ? <OwnRecords /> : <SharedRecords person={person} />}</>
      : <div className="blank locked"><Icon name="lock" size={26} /><h2>Aquest perfil és privat</h2>
        <p>{relation === 'requested' ? `Quan ${name} t’accepti, veuràs les seves ampolles i records.` : 'Segueix-lo per veure’n les ampolles i els records.'}</p></div>}
  </section>;
}

function Count({ href, count, word, means }: { href?: string; count: number; word: { one: string; many: string }; means?: string }) {
  const content = <><b>{count.toLocaleString('ca')}</b> {count === 1 ? word.one : word.many}{means && <span className="sr-only">. {means}</span>}</>;
  return href ? <a href={href}>{content}</a> : <span>{content}</span>;
}

export function PeopleList({ handle, list }: { handle: string; list: 'followers' | 'following' }) {
  const { api } = useSession();
  const { value: person, loaded, failed } = useQuery(`person:${handle}`, () => api.person(handle));
  const own = person?.relation === 'self';
  return <section className="narrow">
    <PageHead title={words[list].title} subtitle={person && meaning[list](own ? undefined : person.name)} back={own ? '#/perfil' : personHref(handle)} />
    {person ? <People key={person.id} person={person} list={list} own={own} /> : <>
      <Status loaded={loaded} failed={failed} />
      {loaded && <Empty title="Aquest perfil no està disponible" />}
    </>}
  </section>;
}

function People({ person, list, own }: { person: Person; list: 'followers' | 'following'; own: boolean }) {
  const { api } = useSession();
  const { items, more, ...status } = usePages(`${list}:${person.id}`, (after) => api[list](person.id, after));
  return <>
    <Status {...status} />
    <ul className="people">{items.map((entry) => <PersonRow key={entry.id} person={entry}
      subtitle={<>@{entry.handle} <ExampleTag person={entry} /></>}><FollowButton person={entry} small /></PersonRow>)}</ul>
    {status.loaded && !items.length && (person.visible
      ? <Empty title={list === 'followers' ? 'Encara no hi ha ningú' : own ? 'Encara no segueixes ningú' : 'Encara no segueix ningú'}>
        {own && list === 'following' && <a className="button primary" href="#/cerca">Cerca persones</a>}</Empty>
      : <Empty title="Aquest perfil és privat" />)}
    <More load={more} />
  </>;
}

export function Requests() {
  const { api } = useSession();
  const { value, ...status } = useQuery('requests', () => api.requests());
  return <section className="narrow">
    <PageHead title="Sol·licituds" subtitle="Persones que volen seguir-te" back="#/perfil" />
    <Status {...status} />
    <ul className="people">{value?.map((person) => <RequestRow key={person.id} person={person} />)}</ul>
    {value && !value.length && <Empty title="Cap sol·licitud pendent" />}
  </section>;
}

function RequestRow({ person }: { person: Person }) {
  const { api, notify } = useSession();
  const answering = useRef(false);
  const [busy, setBusy] = useState(false);

  async function answer(accept: boolean) {
    if (answering.current) return;
    answering.current = true;
    setBusy(true);
    try {
      await api.answerRequest(person.id, accept);
      refreshQueries();
    } catch {
      answering.current = false;
      setBusy(false);
      notify(failure);
    }
  }

  return <PersonRow person={person} subtitle={<>@{person.handle} <ExampleTag person={person} /></>}>
    <button type="button" className="button primary small request-action" aria-label={`Accepta ${person.name}`} disabled={busy} onClick={() => void answer(true)}>Accepta</button>
    <button type="button" className="button secondary small request-action" aria-label={`Rebutja ${person.name}`} disabled={busy} onClick={() => void answer(false)}>Rebutja</button>
  </PersonRow>;
}

export function OrderFavorites() {
  const { collection, favorites, setFavorites } = useSession();
  const [dragging, setDragging] = useState<string>();
  const [message, setMessage] = useState('');
  const views = favorites.flatMap((id) => collection.bottles.find(({ bottle }) => bottle.id === id) ?? []);

  function move(id: string, to: number) {
    const order = views.map(({ bottle }) => bottle.id);
    const from = order.indexOf(id);
    if (to < 0 || to >= order.length || to === from) return;
    order.splice(to, 0, ...order.splice(from, 1));
    setFavorites(order);
    const view = views[from];
    setMessage(`${bottleName(view)}, posició ${to + 1} de ${order.length}`);
  }

  return <section className="narrow">
    <PageHead title="Preferides" subtitle="L’ordre del prestatge del teu perfil" back="#/perfil" />
    <ol className="order">{views.map((view, index) => {
      const { id } = view.bottle;
      return <li key={id} className={dragging === id ? 'moving' : undefined}>
        <span className="mini-bottle"><BottleImage view={view} /></span>
        <strong>{bottleName(view)}</strong>
        <FavoriteButton view={view} />
        <button type="button" className="plain-button" aria-label={`Puja ${bottleName(view)}`} disabled={!index} onClick={() => move(id, index - 1)}><Icon name="up" /></button>
        <button type="button" className="plain-button handle-button" aria-label={`Mou ${bottleName(view)} amb les fletxes`}
          onKeyDown={(event) => {
            const by = { ArrowUp: -1, ArrowDown: 1 }[event.key];
            if (by) { event.preventDefault(); move(id, index + by); }
          }}
          onPointerDown={(event) => { if (event.button) return; event.currentTarget.setPointerCapture(event.pointerId); setDragging(id); }}
          onPointerMove={(event) => {
            if (dragging !== id) return;
            const list = event.currentTarget.closest('ol')!.getBoundingClientRect();
            move(id, Math.max(0, Math.min(views.length - 1, Math.floor((event.clientY - list.top) / (list.height / views.length)))));
          }}
          onPointerUp={() => setDragging(undefined)} onPointerCancel={() => setDragging(undefined)}><Icon name="grip" /></button>
      </li>;
    })}</ol>
    <p className="sr-only" role="status">{message}</p>
    {!views.length && <Empty title="Cap preferida"><p>Marca-les amb l’estrella des de la vinoteca.</p><a className="button primary" href="#/vinoteca">Vés a la vinoteca</a></Empty>}
  </section>;
}

/** A small square is enough for a face, and it fits in this browser. */
async function squarePhoto(file: File): Promise<Blob> {
  const image = await createImageBitmap(file);
  const side = Math.min(image.width, image.height);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = Math.min(400, side);
  const context = canvas.getContext('2d', { alpha: false })!;
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, canvas.width, canvas.height);
  image.close();
  return new Promise((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('Photo encoding failed')), 'image/jpeg', .86));
}

export function EditProfile() {
  const { account, api } = useSession();
  const { value: me, ...status } = useQuery('me', () => api.me());
  return <section className="narrow"><PageHead title="Edita el perfil" back="#/perfil" />
    {me ? <ProfileForm me={me} /> : <Status {...status} />}
    {account && <a className="button secondary wide account-link" href="#/perfil/compte">{account.api ? 'Compte' : 'Continua amb Google'}</a>}</section>;
}

function ProfileForm({ me }: { me: Person }) {
  const { api } = useSession();
  const operation = useRef<'photo' | 'save'>(undefined);
  const [busy, setBusy] = useState<'photo' | 'save'>();
  const [avatar, setAvatar] = useState<Blob | null>();
  const [error, setError] = useState('');
  const preview = avatar === undefined ? me.avatar : avatar ?? undefined;

  async function chooseAvatar(file: File) {
    if (operation.current) return;
    operation.current = 'photo';
    setBusy('photo');
    setError('');
    try { setAvatar(await squarePhoto(file)); }
    catch { setError('Aquesta foto no s’ha pogut obrir. Prova un altre fitxer.'); }
    finally {
      operation.current = undefined;
      setBusy(undefined);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (operation.current) return;
    const form = event.currentTarget;
    const path = location.hash;
    const data = new FormData(form);
    const text = (name: string) => String(data.get(name) ?? '').trim();
    if (!text('name')) { setError('Escriu un nom.'); return; }
    operation.current = 'save';
    setBusy('save');
    setError('');
    try {
      await api.updateMe({
        name: text('name'), handle: text('handle').toLowerCase(), bio: text('bio'), isPrivate: data.has('isPrivate'),
        ...(avatar !== undefined && { avatar }),
      });
      refreshQueries();
      if (form.isConnected && location.hash === path) goBack('#/perfil');
    } catch (failed) {
      setError(failed instanceof HandleTakenError ? 'Aquest àlies ja el fa servir algú altre.' : failure);
      operation.current = undefined;
      setBusy(undefined);
    }
  }

  return <form className="editor" onSubmit={submit}>
    <div className="avatar-edit">
      <Avatar person={{ ...me, avatar: preview }} size={92} />
      <div className="actions">
        <FilePicker disabled={Boolean(busy)} onFiles={([file]) => { void chooseAvatar(file); }}>Tria una foto</FilePicker>
        {preview && <button type="button" className="button secondary" disabled={Boolean(busy)} onClick={() => setAvatar(null)}>Treu la foto</button>}
      </div>
    </div>
    <label>Nom <input name="name" required maxLength={50} defaultValue={me.name} autoComplete="off" disabled={busy === 'save'} /></label>
    <label>Àlies <input name="handle" required minLength={3} maxLength={30} pattern="[A-Za-z0-9._]+" title="Lletres sense accents, xifres, punts i guions baixos"
      autoCapitalize="none" autoComplete="off" spellCheck={false} defaultValue={me.handle} disabled={busy === 'save'} /></label>
    <label>Bio <textarea name="bio" rows={2} maxLength={150} defaultValue={me.bio} disabled={busy === 'save'} /></label>
    <div><label className="switch"><input type="checkbox" role="switch" name="isPrivate" defaultChecked={me.isPrivate} disabled={busy === 'save'} /> Perfil privat</label>
      <p className="muted">Només qui acceptis veurà les teves ampolles i records.</p></div>
    {error && <p role="alert">{error}</p>}
    <button className="button primary wide" disabled={Boolean(busy)}>Desa</button>
  </form>;
}

/** Somebody else's bottle: to look at, not to change. */
export function PersonBottle({ handle, id }: { handle: string; id: string }) {
  const { api } = useSession();
  const { value: person, ...status } = useQuery(`person:${handle}`, () => api.person(handle));
  const back = personHref(handle, 'vinoteca');
  if (!person) return <section className="narrow"><PageHead title="" back={back} /><Status {...status} />{status.loaded && <Empty title="Aquest perfil no està disponible" />}</section>;
  return <BottleOf key={person.id} person={person} id={id} back={back} />;
}

function BottleOf({ person, id, back }: { person: Person; id: string; back: string }) {
  const { api } = useSession();
  const { value: bottles, ...status } = useQuery(`cellar:${person.id}`, () => api.cellar(person.id));
  const posts = usePages(`posts:${person.id}`, (after) => api.posts(person.id, after));
  const view = bottles?.find(({ bottle }) => bottle.id === id);
  const about = posts.items.filter((post) => post.bottle.bottle.id === id);
  if (!view) return <section className="narrow"><PageHead title="" back={back} /><Status {...status} />{status.loaded && <Empty title="Aquesta ampolla ja no hi és" />}</section>;
  return <section className="feed">
    <BackLink href={back} />
    <div className="detail-art"><BottleImage view={view} alt={bottleName(view)} /></div>
    <div className="bottle-head"><h1>{bottleName(view)}</h1>
      {view.product.producer && <p>{view.product.producer}</p>}
      <p className="muted">{bottleMetadata(view)}</p>
      <a className="owner" href={personHref(person.handle)}><Avatar person={person} size={28} /> A la vinoteca de {person.name}</a></div>
    <Status loaded={posts.loaded} failed={posts.failed} />
    {about.map((post) => <PostCard key={post.id} post={post} />)}
    <More load={posts.more} />
  </section>;
}
