import { memo, useRef, useState } from 'react';
import { BottleImage } from '../BottleImage.tsx';
import { bottleName } from '../model.ts';
import { PlaceCard } from '../place/PlaceMap.tsx';
import { BackLink, ConfirmDialog, Icon } from '../ui.tsx';
import type { Picture, Post } from './api.ts';
import { failure, useSession } from './context.ts';
import { formatRating, timeAgo } from './format.ts';
import { Avatar, ExampleTag, MoreMenu, personHref, PictureImage, useBottleHref } from './parts.tsx';
import { change, refreshQueries } from './query.ts';

const ratios = new Map<Picture, number>(); // Known shapes, so going back does not move the page.

function Photos({ photos, href, title }: { photos: Picture[]; href?: string; title: string }) {
  const [ratio, setRatio] = useState(ratios.get(photos[0]) ?? 4 / 5);
  const [shown, setShown] = useState(0);
  const strip = useRef<HTMLDivElement>(null);
  const many = photos.length > 1;
  const images = photos.map((photo, index) => <PictureImage key={index} picture={photo}
    alt={many ? `${title}, foto ${index + 1} de ${photos.length}` : `Foto: ${title}`}
    onRatio={index ? undefined : (natural) => {
      const next = Math.min(1.91, Math.max(4 / 5, natural));
      ratios.set(photo, next);
      setRatio(next);
    }} />);
  return <>
    <div ref={strip} className="photos" style={{ aspectRatio: ratio }} tabIndex={many ? 0 : undefined} role={many ? 'group' : undefined}
      aria-label={many ? 'Fotos' : undefined}
      onScroll={({ currentTarget }) => setShown(Math.round(currentTarget.scrollLeft / currentTarget.clientWidth))}>
      {href ? <a href={href} tabIndex={-1}>{images}</a> : images}
    </div>
    {many && <span className="dots" aria-hidden="true">{photos.map((_, index) => <i key={index} className={index === shown ? 'on' : undefined} />)}</span>}
    {many && shown > 0 && <button type="button" className="photo-step before" aria-label="Foto anterior"
      onClick={() => strip.current!.scrollBy({ left: -strip.current!.clientWidth })}><Icon name="back" size={18} /></button>}
    {many && shown < photos.length - 1 && <button type="button" className="photo-step after" aria-label="Foto següent"
      onClick={() => strip.current!.scrollBy({ left: strip.current!.clientWidth })}><Icon name="arrow" size={18} /></button>}
  </>;
}

export const PostCard = memo(function PostCard({ post, full, onGone, onComments, onSave }: {
  post: Post; full?: boolean; onGone?: () => void; onComments?: () => void; onSave?: () => void;
}) {
  const { api, store, collection, refresh, notify } = useSession();
  const [removing, setRemoving] = useState(false);
  const busy = useRef({ like: false, save: false, withdraw: false });
  const [liking, setLiking] = useState(false);
  const [saving, setSaving] = useState(false);
  const bottleHref = useBottleHref()(post.bottle, post.author);
  const own = collection.publications.find(({ id }) => id === post.id);
  const { product } = post.bottle;
  const name = bottleName(post.bottle);
  const title = post.title || name;
  const href = `#/publicacio/${encodeURIComponent(post.id)}`;
  const about = [product.origin, post.rating && `★ ${formatRating(post.rating)}`].filter(Boolean).join(' · ');
  const Heading = full ? 'h1' : 'h2';
  const companions = post.companions ?? [], joint = post.joint ? companions : [];
  const when = <small><time dateTime={post.publishedAt}>{timeAgo(post.publishedAt)}</time>{post.location && ` · ${post.location}`}</small>;

  const like = (liked: boolean) => (value: Post) => ({ liked, likes: value.likes + Number(liked) - Number(value.liked) });
  async function toggleLike() {
    if (busy.current.like) return;
    busy.current.like = true;
    setLiking(true);
    try { await change(post, like(!post.liked), like(post.liked), () => api.like(post.id, !post.liked)); }
    catch { notify(failure); }
    finally {
      busy.current.like = false;
      setLiking(false);
    }
  }
  async function toggleSave() {
    if (busy.current.save) return;
    busy.current.save = true;
    setSaving(true);
    try {
      await change(post, () => ({ saved: !post.saved }), () => ({ saved: post.saved }), () => api.save(post.id, !post.saved));
      onSave?.();
    } catch { notify(failure); }
    finally {
      busy.current.save = false;
      setSaving(false);
    }
  }
  async function remove() {
    if (!own || busy.current.withdraw) return;
    busy.current.withdraw = true;
    try {
      await store.withdraw(own.memoryId);
      await refresh();
      onGone?.();
    } catch { notify(failure); }
    finally { busy.current.withdraw = false; }
  }

  return <article className={`post ${post.photos.length ? '' : 'no-photo'}`}>
    <header className="post-author">
      {full && <BackLink href="#/inici" />}
      {joint.length > 0 ? <div className="joint">
        <span className="pair" aria-hidden="true"><Avatar person={post.author} size={30} /><Avatar person={joint[0]} size={30} /></span>
        <span><strong><a href={personHref(post.author.handle)}>{post.author.name}</a> i {joint.length > 1 ? `${joint.length} més`
          : <a href={personHref(joint[0].handle)}>{joint[0].name}</a>}</strong>{when}</span>
      </div> : <a href={personHref(post.author.handle)}>
        <Avatar person={post.author} size={36} />
        <span><strong>{post.author.name}</strong>{when}</span>
      </a>}
      <ExampleTag person={post.author} />
      {own ? <MoreMenu label="Opcions de la publicació" items={[
        { label: 'Edita', onSelect: () => { location.hash = `#/record/${own.memoryId}/edita`; } },
        { label: 'Elimina la publicació', danger: true, onSelect: () => { if (!busy.current.withdraw) setRemoving(true); } },
      ]} /> : <MoreMenu label={`Opcions de la publicació de ${post.author.name}`} report={{ postId: post.id }}
        block={{ person: post.author, done: () => { refreshQueries(); onGone?.(); } }} />}
    </header>
    <div className="post-media">
      {post.photos.length > 0 && <Photos photos={post.photos} href={full ? undefined : href} title={title} />}
      <a className="post-bottle" href={bottleHref} aria-label={name} tabIndex={post.title ? -1 : undefined} aria-hidden={post.title ? true : undefined}>
        <BottleImage view={post.bottle} />
      </a>
    </div>
    <div className="post-copy">
      <Heading>{full ? title : <a href={href}>{title}</a>}</Heading>
      {companions.length > 0 && joint.length !== 1 && <p className="companions muted">amb {companions.map(({ id, handle }, index) =>
        <span key={id}>{index > 0 && ', '}<a href={personHref(handle)}>@{handle}</a></span>)}</p>}
      {post.comment && <p className="comment">{post.comment}</p>}
      <p className="post-wine">{post.title && <a href={bottleHref}>{name}</a>}
        {about && <small aria-label={post.rating ? `${product.origin ? `${product.origin}, ` : ''}${formatRating(post.rating)} de 5` : undefined}
          role={post.rating ? 'img' : undefined}>{about}</small>}</p>
      {full && <PlaceCard place={post.where} />}
    </div>
    <div className="post-actions">
      <button type="button" className="heart" aria-pressed={post.liked} aria-disabled={liking} aria-label={`M’agrada, ${post.likes}`} onClick={toggleLike}>
        <Icon name="heart" />{post.likes > 0 && <span>{post.likes}</span>}</button>
      {onComments ? <button type="button" onClick={onComments} aria-label={`Comentaris, ${post.comments}`}>
        <Icon name="chat" />{post.comments > 0 && <span>{post.comments}</span>}
      </button> : <a href={href} aria-label={`Comentaris, ${post.comments}`}>
        <Icon name="chat" />{post.comments > 0 && <span>{post.comments}</span>}
      </a>}
      <button type="button" className="keep" aria-pressed={post.saved} aria-disabled={saving} aria-label="Desa" onClick={toggleSave}><Icon name="save" /></button>
    </div>
    {removing && <ConfirmDialog label="Elimina la publicació" question="Desapareixerà del feed. El record es queda a la teva col·lecció."
      onClose={() => setRemoving(false)} onConfirm={() => void remove()} />}
  </article>;
});
