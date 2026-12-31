import { useDeferredValue, useEffect, useState } from 'react';
import { BottleImage } from '../BottleImage.tsx';
import { bottleName } from '../model.ts';
import { Icon } from '../ui.tsx';
import type { Post } from './api.ts';
import { useSession } from './context.ts';
import { normalize } from './format.ts';
import { replacePath } from './nav.ts';
import { Empty, ExampleTag, More, PageHead, PersonRow, PictureImage, Status, Trio, useBottleHref } from './parts.tsx';
import { PostCard } from './PostCard.tsx';
import { usePages, useQuery } from './query.ts';
import { plural } from './words.ts';

const tabs = [['', 'Persones'], ['ampolles', 'Ampolles'], ['llocs', 'Llocs']] as const;
let written = ''; // Kept when coming back from a result.

export function Search({ tab = '' }: { tab?: string }) {
  const [text, setText] = useState(written);
  const query = useDeferredValue(normalize(text));
  useEffect(() => { written = text; }, [text]);
  return <section className="narrow">
    <div className="page-title"><h1>Cerca</h1></div>
    <label className="search"><Icon name="search" size={20} /><span className="sr-only">Cerca persones, ampolles i llocs</span>
      <input type="search" placeholder="Persones, ampolles, llocs" autoComplete="off" value={text} onChange={(event) => setText(event.target.value)} /></label>
    <nav className="tabs" aria-label="Què vols cercar">{tabs.map(([id, label]) => <a key={id} href={`#/cerca${id && `/${id}`}`}
      aria-current={tab === id ? 'page' : undefined} onClick={(event) => {
        // Changing tab is not a step to go back through.
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        replacePath(event.currentTarget.href);
      }}>{label}</a>)}</nav>
    {tab === 'ampolles' ? <Bottles key={query} query={query} /> : tab === 'llocs' ? <Places query={query} /> : <People key={query} query={query} />}
  </section>;
}

function Nothing({ query }: { query: string }) {
  return <Empty title={query ? 'Cap resultat' : 'Encara no hi ha res'}>{query && <p>Prova-ho amb menys lletres o en una altra pestanya.</p>}</Empty>;
}

function People({ query }: { query: string }) {
  const { api } = useSession();
  const { items, more, ...status } = usePages(`people:${query}`, (after) => api.searchPeople(query, after));
  return <>
    <Status {...status} />
    <ul className="people">{items.map((person) => <PersonRow key={person.id} person={person}
      subtitle={<>{plural(person.bottles, { one: 'ampolla', many: 'ampolles' })} <ExampleTag person={person} /></>}>
      {person.visible ? <Trio bottles={person.preview} /> : <span className="row-lock"><Icon name="lock" size={18} /><span className="sr-only">Perfil privat</span></span>}
    </PersonRow>)}</ul>
    {status.loaded && !items.length && <Nothing query={query} />}
    <More load={more} />
  </>;
}

function Bottles({ query }: { query: string }) {
  const { api } = useSession();
  const hrefOf = useBottleHref();
  const { items, more, ...status } = usePages(`bottles:${query}`, (after) => api.searchBottles(query, after));
  return <>
    <Status {...status} />
    <ul className="bottle-list">{items.map(({ bottle, owner }) => <li key={`${owner.id}-${bottle.bottle.id}`}><a href={hrefOf(bottle, owner)}>
      <span className="list-art"><BottleImage view={bottle} /></span>
      <span className="row-copy"><strong>{bottleName(bottle)}</strong>
        {bottle.product.origin && <span>{bottle.product.origin}</span>}<small>{owner.name} <ExampleTag person={owner} /></small></span>
    </a></li>)}</ul>
    {status.loaded && !items.length && <Nothing query={query} />}
    <More load={more} />
  </>;
}

/** Places come from the posts of the people followed: the only ones whose location the user has been shown. */
function usePlaces() {
  const { api } = useSession();
  const { value, ...status } = useQuery('places', async () => {
    const posts: Post[] = [];
    let after: string | undefined;
    for (let pages = 0; pages < 5; pages++) {
      const { items, next } = await api.feed(after);
      posts.push(...items.filter(({ location }) => location));
      if (!next) break;
      after = next;
    }
    return posts;
  });
  const places = [...new Set(value?.map(({ location }) => location!))].sort((a, b) => a.localeCompare(b, 'ca'))
    .map((name) => ({ name, posts: value!.filter(({ location }) => location === name) }));
  return { places, ...status };
}

function Places({ query }: { query: string }) {
  const { places, ...status } = usePlaces();
  const found = places.filter(({ name }) => normalize(name).includes(query));
  return <>
    <Status {...status} />
    <ul className="places">{found.map(({ name, posts }) => {
      const cover = posts.find(({ photos }) => photos.length);
      return <li key={name}><a href={`#/cerca/llocs/${encodeURIComponent(name)}`}>
        <span className="place-cover">{cover ? <PictureImage picture={cover.photos[0]} alt="" /> : <Icon name="pin" />}</span>
        <strong>{name}</strong><small>{plural(posts.length, { one: 'publicació', many: 'publicacions' })}</small></a></li>;
    })}</ul>
    {status.loaded && !found.length && (query ? <Nothing query={query} />
      : <Empty title="Encara no hi ha llocs"><p>Aquí surten els llocs que comparteix la gent que segueixes.</p></Empty>)}
  </>;
}

export function PlacePage({ name }: { name: string }) {
  const { places, ...status } = usePlaces();
  const posts = places.find((place) => place.name === name)?.posts ?? [];
  return <section className="feed"><PageHead title={name} back="#/cerca/llocs" />
    <Status {...status} />
    {posts.map((post) => <PostCard key={post.id} post={post} />)}
    {status.loaded && !posts.length && <Empty title="Aquí ja no hi ha publicacions" />}
  </section>;
}
