import { useEffect, useRef, useState } from 'react';
import { BottleImage } from '../BottleImage.tsx';
import { bottleName } from '../model.ts';
import { Icon } from '../ui.tsx';
import type { Activity, ActivityPost, Invitation, SocialApi } from './api.ts';
import { failure, useSession } from './context.ts';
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
    <Icon name="bell" size={25} />{news && news.requests + news.activity + (news.invitations ?? 0) > 0 && <i />}
  </a>;
}

export function ActivityPage() {
  const { api } = useSession();
  const news = useNews();
  const requests = useQuery('requests', () => api.requests());
  const invitations = useQuery('invitations', async () => api.invitations?.() ?? []);
  const invited = invitations.value;
  const { items, more, loaded, failed } = usePages('activity', (after) => api.activity(after));
  const waiting = requests.value;
  const newest = items[0]?.at;
  useEffect(() => { if (waiting) learnNews({ requests: waiting.length }); }, [waiting]);
  useEffect(() => { if (invited) learnNews({ invitations: invited.length }); }, [invited]);
  useEffect(() => { if (newest) void markSeen(api, newest); }, [api, newest]);
  // Something arrived with the list already open.
  const known = useRef(news);
  useEffect(() => {
    if (news && known.current && (news.activity > known.current.activity ||
      (news.invitations ?? 0) > (known.current.invitations ?? 0))) refreshQueries();
    known.current = news;
  }, [news]);

  const ready = loaded && requests.loaded && invitations.loaded;
  const broken = (failed && !loaded) || (requests.failed && !requests.loaded) || (invitations.failed && !invitations.loaded);
  return <section className="narrow"><PageHead title="Avisos" back="#/inici" />
    <Status loaded={ready} failed={broken} />
    {broken && <button type="button" className="button secondary activity-retry" onClick={refreshQueries}>Torna-ho a provar</button>}
    {invited && invited.length > 0 && <section className="waiting-people">
      <h2>Invitacions</h2>
      <ul className="people">{invited.map((item) => <InvitationRow key={item.id} item={item} />)}</ul>
    </section>}
    {waiting && waiting.length > 0 && <section className="waiting-people">
      <h2>Volen seguir-te</h2>
      <ul className="people">{waiting.map((person) => <RequestRow key={person.id} person={person} />)}</ul>
    </section>}
    {items.length > 0 && <>
      {(Boolean(waiting?.length) || Boolean(invited?.length)) && <h2>Activitat</h2>}
      <ul className="activity">{items.map((item) => <ActivityRow key={item.id} item={item} />)}</ul>
    </>}
    {ready && !items.length && !waiting?.length && !invited?.length && <Empty title="Encara no hi ha avisos">
      <p>Aquí veuràs els m’agrada, els comentaris i qui comença a seguir-te.</p></Empty>}
    <More load={more} />
  </section>;
}

function InvitationRow({ item }: { item: Invitation }) {
  const { api, account, notify } = useSession();
  const [busy, setBusy] = useState(false);
  const { person, bottle } = item;
  async function answer(accept: boolean) {
    if (busy) return;
    setBusy(true);
    const route = location.hash;
    try {
      const id = await api.answerInvitation!(item, accept);
      if (accept) {
        if (!id || !await account?.sync?.(id)) { notify(failure); return; }
        if (location.hash === route) location.hash = `#/record/${id}`;
      }
    } catch { notify(failure); }
    finally { refreshQueries(); setBusy(false); }
  }
  return <li className="invitation">
    <Avatar person={person} size={44} />
    <div>
      <p><a href={personHref(person.handle)}><strong>@{person.handle}</strong></a> et convida a compartir <strong>{bottleName(bottle)}</strong></p>
      <small>Si acceptes, l’ampolla es desarà al teu Celler. Si @{person.handle} publica el record, també sortirà al teu perfil.</small>
      <div className="actions">
        <button type="button" className="button primary" disabled={busy} onClick={() => void answer(true)}>Accepta</button>
        <button type="button" className="button secondary" disabled={busy} onClick={() => void answer(false)}>Rebutja</button>
      </div>
    </div>
  </li>;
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
