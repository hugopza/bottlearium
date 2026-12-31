import { useCallback, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Icon } from '../ui.tsx';
import type { PostComment } from './api.ts';
import { useSession } from './context.ts';
import { timeAgo } from './format.ts';
import { getPath, goBack, usePath } from './nav.ts';
import { Avatar, Empty, MoreMenu, More, PageHead, personHref, Status } from './parts.tsx';
import { PostCard } from './PostCard.tsx';
import { change, refreshQueries, usePages, useQuery } from './query.ts';

export function Feed() {
  const { api } = useSession();
  const { items, more, ...status } = usePages('feed', (after) => api.feed(after));
  return <section className="feed"><h1 className="sr-only">Inici</h1>
    <Status {...status} />
    {items.map((post) => <PostCard key={post.id} post={post} />)}
    {status.loaded && !items.length && <Empty title="Encara no hi ha res per veure">
      <p>Segueix algú i aquí veuràs què destapa.</p><a className="button primary" href="#/cerca">Cerca persones</a>
    </Empty>}
    <More load={more} />
  </section>;
}

export function SavedPosts() {
  const { api } = useSession();
  const { items, more, ...status } = usePages('saved', (after) => api.saved(after));
  const saved = items.filter((post) => post.saved);
  return <section className="feed"><PageHead title="Desats" back="#/perfil" />
    <Status {...status} />
    {saved.map((post) => <PostCard key={post.id} post={post} onSave={refreshQueries} />)}
    {status.loaded && !saved.length && !more && <Empty title="Res desat"><p>Toca la cinta d’una publicació per trobar-la aquí.</p></Empty>}
    <More load={more} />
  </section>;
}

export function PostPage({ id }: { id: string }) {
  const { api, notify } = useSession();
  const path = usePath();
  const { value: post, loaded, failed } = useQuery(`post:${id}`, () => api.post(id));
  const me = useQuery('me', () => api.me()).value;
  const comments = usePages(`comments:${id}`, (after) => api.comments(id, after));
  const [text, setText] = useState('');
  const [pending, setPending] = useState<string>();
  const input = useRef<HTMLTextAreaElement>(null);
  const sending = useRef(false);
  const deleting = useRef(new Set<string>());
  const openComments = useCallback(() => input.current?.focus(), []);
  const leavePost = useCallback(() => {
    if (input.current?.isConnected && getPath() === path) goBack('#/inici');
  }, [path]);

  if (!post) return <section className="feed"><PageHead title="Publicació" back="#/inici" /><Status loaded={loaded} failed={failed} />
    {loaded && <Empty title="Aquesta publicació ja no hi és" />}</section>;

  const count = (by: number) => (value: { comments: number }) => ({ comments: value.comments + by });
  async function send(event: FormEvent) {
    event.preventDefault();
    const written = text.trim();
    if (!written || sending.current) return;
    sending.current = true;
    setPending(written);
    try {
      await change(post!, count(1), count(-1), () => api.addComment(id, written));
      setText((current) => current === text ? '' : current);
      refreshQueries();
    } catch {
      notify('No s’ha pogut enviar el comentari.');
    } finally {
      sending.current = false;
      setPending(undefined);
    }
  }
  async function remove(comment: PostComment) {
    if (deleting.current.has(comment.id)) return;
    deleting.current.add(comment.id);
    try {
      await change(post!, count(-1), count(1), () => api.deleteComment(comment.id));
      refreshQueries();
    } catch { notify('No s’ha pogut eliminar el comentari.'); }
    finally { deleting.current.delete(comment.id); }
  }

  return <section className="feed post-page">
    <PostCard post={post} full onGone={leavePost} onComments={openComments} />
    <section className="comments" aria-label="Comentaris">
      <Status loaded={comments.loaded && !comments.failed} failed={comments.failed} />
      {comments.loaded && !comments.failed && !comments.items.length && !pending && <p className="muted">Encara no hi ha comentaris.</p>}
      <ul>
        {comments.items.map((comment) => <li key={comment.id}>
          <a href={personHref(comment.author.handle)} tabIndex={-1} aria-hidden="true"><Avatar person={comment.author} size={34} /></a>
          <div><p><a href={personHref(comment.author.handle)}><strong>{comment.author.name}</strong></a> <small>{timeAgo(comment.createdAt)}</small></p>
            <p className="comment">{comment.text}</p></div>
          {comment.mine
            ? <MoreMenu label="Opcions del teu comentari" items={[{ label: 'Elimina el comentari', danger: true, onSelect: () => void remove(comment) }]} />
            : <MoreMenu label={`Opcions del comentari de ${comment.author.name}`} report={{ commentId: comment.id }} />}
        </li>)}
        {pending && me && <li className="sending"><Avatar person={me} size={34} /><div><p><strong>{me.name}</strong></p><p className="comment">{pending}</p></div></li>}
      </ul>
      <More load={comments.more} />
    </section>
    <form className="composer" onSubmit={send}>
      {me && <Avatar person={me} size={34} />}
      <label><span className="sr-only">Escriu un comentari</span>
        <textarea ref={input} rows={1} maxLength={1000} placeholder="Escriu un comentari" value={text} onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && matchMedia('(hover: hover)').matches) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} /></label>
      <button className="send" aria-label="Envia" disabled={!text.trim() || Boolean(pending)}><Icon name="up" size={20} /></button>
    </form>
  </section>;
}
