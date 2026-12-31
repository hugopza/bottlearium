import { useEffect, useRef } from 'react';
import { BottleImage } from '../BottleImage.tsx';
import { Icon } from '../ui.tsx';
import type { Activity, ActivityPost, SocialApi } from './api.ts';
import { useSession } from './context.ts';
import { timeAgo } from './format.ts';
import { bellLabel, learnNews, markSeen, refreshNews, sentence, useNews } from './news.ts';
import { Avatar, Empty, ExampleTag, FollowButton, More, PageHead, personHref, PictureImage, Status } from './parts.tsx';
import { RequestRow } from './Profile.tsx';
import { refreshQueries, usePages, useQuery } from './query.ts';
import './activity.css';

/** `remote`: the news come from a server, so it is not asked again at once. */
export function Bell({ api, home, remote }: { api?: SocialApi; home: boolean; remote: boolean }) {
  const news = useNews();
  useEffect(() => {
    if (!api) return;
    const refresh = () => { if (document.visibilityState === 'visible') void refreshNews(api, remote ? undefined : 0); };
    refresh();
    document.addEventListener('visibilitychange', refresh);
    return () => document.removeEventListener('visibilitychange', refresh);
  }, [api, home, remote]);
  return <a className="plain-button bell" href="#/avisos" aria-label={bellLabel(news)}>
    <Icon name="bell" size={25} />{news && news.requests + news.activity > 0 && <i />}
  </a>;
}

export function ActivityPage() {
  const { api } = useSession();
  const news = useNews();
  const requests = useQuery('requests', () => api.requests());
  const { items, more, loaded, failed } = usePages('activity', (after) => api.activity(after));
  const waiting = requests.value;
  const newest = items[0]?.at;
  useEffect(() => { if (waiting) learnNews({ requests: waiting.length }); }, [waiting]);
  useEffect(() => { if (newest) void markSeen(api, newest); }, [api, newest]);
  // Something arrived with the list already open.
  const known = useRef(news?.activity);
  useEffect(() => {
    if (news && known.current !== undefined && news.activity > known.current) refreshQueries();
    known.current = news?.activity;
  }, [news]);

  const ready = loaded && requests.loaded;
  const broken = (failed && !loaded) || (requests.failed && !requests.loaded);
  return <section className="narrow"><PageHead title="Avisos" back="#/inici" />
    <Status loaded={ready} failed={broken} />
    {broken && <button type="button" className="button secondary activity-retry" onClick={refreshQueries}>Torna-ho a provar</button>}
    {waiting && waiting.length > 0 && <section className="waiting-people">
      <h2>Volen seguir-te</h2>
      <ul className="people">{waiting.map((person) => <RequestRow key={person.id} person={person} />)}</ul>
    </section>}
    {items.length > 0 && <>
      {waiting && waiting.length > 0 && <h2>Activitat</h2>}
      <ul className="activity">{items.map((item) => <ActivityRow key={item.id} item={item} />)}</ul>
    </>}
    {ready && !items.length && !waiting?.length && <Empty title="Encara no hi ha avisos">
      <p>Aquí veuràs els m’agrada, els comentaris i qui comença a seguir-te.</p></Empty>}
    <More load={more} />
  </section>;
}

function ActivityRow({ item }: { item: Activity }) {
  const { person } = item;
  const [before, after] = sentence(item);
  const post = 'post' in item ? item.post : undefined;
  return <li>
    <a href={post ? `#/publicacio/${encodeURIComponent(post.id)}` : personHref(person.handle)}>
      <Avatar person={person} size={44} />
      <span className="activity-copy">
        <span>{before}<strong>{person.name}</strong>{after}</span>
        {item.kind === 'comment' && <q>{item.text}</q>}
        <small><time dateTime={item.at}>{timeAgo(item.at)}</time> <ExampleTag person={person} /></small>
      </span>
      {post && <Thumbnail post={post} />}
    </a>
    {item.kind === 'follow' && <FollowButton person={item.person} small />}
  </li>;
}

function Thumbnail({ post: { title, picture, bottle } }: { post: ActivityPost }) {
  return <span className="activity-post">
    {picture ? <PictureImage picture={picture} alt={title} /> : bottle && <BottleImage view={bottle} alt={title} />}
  </span>;
}
