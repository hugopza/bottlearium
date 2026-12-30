import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { BottleImage } from '../BottleImage.tsx';
import type { BottleView } from '../model.ts';
import { bottleName } from '../model.ts';
import { BackLink, Icon } from '../ui.tsx';
import type { Person, PersonRef, Picture } from './api.ts';
import { failure, useSession } from './context.ts';
import { change } from './query.ts';

export const personHref = (handle: string, page = '') => `#/persona/${encodeURIComponent(handle)}${page && `/${page}`}`;

export function useBottleHref() {
  const { collection } = useSession();
  return ({ bottle }: BottleView, owner: PersonRef) => collection.bottles.some((view) => view.bottle.id === bottle.id)
    ? `#/ampolla/${bottle.id}` : personHref(owner.handle, `ampolla/${bottle.id}`);
}

export function PictureImage({ picture, alt, className, onRatio }: {
  picture: Picture; alt: string; className?: string; onRatio?: (ratio: number) => void;
}) {
  const [url, setUrl] = useState(typeof picture === 'string' ? picture : '');
  useEffect(() => {
    if (typeof picture === 'string') { setUrl(picture); return; }
    const objectUrl = URL.createObjectURL(picture);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [picture]);
  return url ? <img className={className} src={url} alt={alt} loading="lazy" decoding="async" draggable={false}
    onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) => onRatio?.(naturalWidth / naturalHeight)} /> : null;
}

const colors = ['#b5553c', '#3f6b57', '#8a6a2f', '#5a5d86', '#7d4a63', '#3d6a80'];

export function Avatar({ person: { id, name, avatar }, size }: { person: PersonRef; size: number }) {
  const tone = [...id].reduce((sum, letter) => (sum * 22 + letter.charCodeAt(0)) % 997, 0) % colors.length;
  return <span className="face" style={{ width: size, height: size, fontSize: size * .4, background: colors[tone] }} aria-hidden="true">
    {avatar ? <PictureImage picture={avatar} alt="" /> : name.trim().charAt(0).toLocaleUpperCase('ca')}
  </span>;
}

export function ExampleTag({ person }: { person: PersonRef }) {
  return person.example ? <span className="example-tag">Exemple</span> : null;
}

export type SheetItem = { label: string; danger?: boolean; onSelect: () => void };

/** Actions that come up from the bottom of the screen. */
export function Sheet({ title, items, onClose }: { title?: string; items: SheetItem[]; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} className="sheet" aria-label={title ?? 'Opcions'} onClose={onClose}
    onClick={(event) => { if (event.target === dialog.current) dialog.current?.close(); }}>
    <div className="sheet-group">
      {title && <p>{title}</p>}
      {items.map(({ label, danger, onSelect }) => <button key={label} type="button" className={danger ? 'sheet-danger' : undefined}
        onClick={() => { dialog.current?.close(); onSelect(); }}>{label}</button>)}
    </div>
    <button type="button" className="sheet-group sheet-cancel" autoFocus onClick={() => dialog.current?.close()}>Cancel·la</button>
  </dialog>;
}

const reasons = ['Ofensiu o d’odi', 'Contingut brossa', 'Es fa passar per algú altre', 'Una altra raó'];

/** One discreet button with everything else: the extra actions, reporting and blocking. */
export function MoreMenu({ label, className = 'plain-button', items = [], report, block }: {
  label: string; className?: string; items?: SheetItem[];
  report?: { personId: string } | { postId: string } | { commentId: string }; block?: { person: PersonRef; done: () => void };
}) {
  const { api, notify } = useSession();
  const [open, setOpen] = useState<'menu' | 'report' | 'block'>();
  const close = () => setOpen(undefined);
  const attempt = async (action: () => Promise<unknown>, done: () => void) => {
    try { await action(); done(); } catch { notify(failure); }
  };
  // The next sheet opens once this one has finished closing.
  const then = (next: 'report' | 'block') => () => setTimeout(() => setOpen(next));
  return <>
    <button type="button" className={className} aria-label={label} aria-haspopup="dialog" onClick={() => setOpen('menu')}><Icon name="more" /></button>
    {open === 'menu' && <Sheet onClose={close} items={[
      ...items,
      ...(report ? [{ label: 'Denuncia', danger: true, onSelect: then('report') }] : []),
      ...(block ? [{ label: `Bloqueja ${block.person.name}`, danger: true, onSelect: then('block') }] : []),
    ]} />}
    {open === 'report' && <Sheet key="report" title="Per què ho denuncies?" onClose={close} items={reasons.map((reason) => ({
      label: reason, onSelect: () => void attempt(() => api.report(report!, reason), () => notify('Denúncia desada en aquest navegador.')),
    }))} />}
    {open === 'block' && <Sheet key="block" title={`No veuràs res de ${block!.person.name} i no et podrà seguir.`} onClose={close} items={[{
      label: 'Bloqueja', danger: true, onSelect: () => void attempt(() => api.block(block!.person.id), block!.done),
    }]} />}
  </>;
}

export function FollowButton({ person, small }: { person: Person; small?: boolean }) {
  const { api, notify } = useSession();
  const [leaving, setLeaving] = useState(false);
  const { relation, name, isPrivate } = person;
  if (relation === 'self') return null;

  function set(next: 'none' | 'requested' | 'following') {
    const send = next === 'none' ? () => api.unfollow(person.id) : () => api.follow(person.id);
    const move = (from: Person['relation'], to: Person['relation']) => (value: Person) => ({
      relation: to, followers: value.followers + Number(to === 'following') - Number(from === 'following'),
    });
    change(person, move(relation, next), move(next, relation), send).catch(() => notify(failure));
  }

  return <>
    <button type="button" className={`button follow ${small ? 'small' : ''} ${relation === 'none' ? 'primary' : 'secondary'}`}
      aria-label={`${relation === 'none' ? 'Segueix' : relation === 'requested' ? 'Sol·licitat' : 'Seguint'}: ${name}`}
      onClick={() => relation === 'none' ? set(isPrivate ? 'requested' : 'following') : setLeaving(true)}>
      {relation === 'none' ? 'Segueix' : relation === 'requested' ? 'Sol·licitat' : 'Seguint'}
    </button>
    {leaving && <Sheet title={name} onClose={() => setLeaving(false)} items={[{
      label: relation === 'requested' ? 'Retira la sol·licitud' : 'Deixa de seguir', danger: true, onSelect: () => set('none'),
    }]} />}
  </>;
}

export function PersonRow({ person, subtitle, children }: { person: Person; subtitle: ReactNode; children?: ReactNode }) {
  return <li className="person-row">
    <a href={personHref(person.handle)}>
      <Avatar person={person} size={46} />
      <span className="person-copy"><strong>{person.name}</strong><small>{subtitle}</small></span>
    </a>
    {children}
  </li>;
}

export function Trio({ bottles }: { bottles: BottleView[] }) {
  return <span className="trio" aria-hidden="true">{bottles.slice(0, 3).map((view) => <BottleImage key={view.bottle.id} view={view} />)}</span>;
}

export function PageHead({ title, subtitle, back, children }: { title: string; subtitle?: string; back: string; children?: ReactNode }) {
  return <div className="page-head">
    <BackLink href={back} />
    <div><h1>{title}</h1>{subtitle && <p className="muted">{subtitle}</p>}</div>
    {children}
  </div>;
}

/** The star that puts a bottle on the shelf of the profile. */
export function FavoriteButton({ view, className = 'plain-button' }: { view: BottleView; className?: string }) {
  const { favorites, setFavorites } = useSession();
  const { id } = view.bottle;
  const marked = favorites.includes(id);
  return <button type="button" className={`${className} star`} aria-pressed={marked} aria-label={`Preferida: ${bottleName(view)}`}
    onClick={() => setFavorites(marked ? favorites.filter((entry) => entry !== id) : [...favorites, id])}>
    <Icon name="star" />
  </button>;
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="blank"><h2>{title}</h2>{children}</div>;
}

/** Asks for the next page shortly before the end of the list comes into view. */
export function More({ load }: { load?: () => Promise<void> }) {
  const mark = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!load) return;
    const observer = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) void load(); }, { rootMargin: '900px' });
    observer.observe(mark.current!);
    return () => observer.disconnect();
  }, [load]);
  return load ? <div ref={mark} className="more" /> : null;
}

export function Status({ loaded, failed }: { loaded: boolean; failed: boolean }) {
  if (loaded) return null;
  return failed ? <p role="alert">No s’ha pogut carregar. Torna-ho a provar d’aquí a una estona.</p> : <p className="sr-only" role="status">Carregant…</p>;
}
