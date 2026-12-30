import { useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { bottleName } from './model.ts';
import type { BottleView, Photo } from './model.ts';
import { cleanPhoto } from './photos.ts';

const icons = {
  home: 'm3 10 9-7 9 7v10H3z M9 20v-6h6v6',
  cellar: 'M6 3h3v6l2 3v8H4v-8l2-3z M15 5h3v5l2 3v7h-7v-7l2-3z',
  scan: 'M8 3H3v5m13-5h5v5M3 16v5h5m8 0h5v-5M7 12h10',
  profile: 'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2',
  bottle: 'M10 3h4v6c0 2 3 2 3 5v6a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1v-6c0-3 3-3 3-5z M10 5h4M7 15h10',
  arrow: 'm9 6 6 6-6 6',
  back: 'm14 5-7 7 7 7',
  plus: 'M12 5v14M5 12h14',
  search: 'M16 10a6 6 0 1 1-12 0 6 6 0 0 1 12 0Zm-1.6 4.4L20 20',
  camera: 'M3 7h4l2-3h6l2 3h4v13H3z M16 13a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  image: 'M3 4h18v16H3z M3 17l5-5 4 4 4-5 5 5M8 8h.1',
  pin: 'M19 10c0 5-7 11-7 11s-7-6-7-11a7 7 0 0 1 14 0Z M14 10a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z',
  book: 'M5 3h14v18H5z M8 8h8M8 12h8M8 16h5',
  close: 'm6 6 12 12M18 6 6 18',
  cube: 'm12 3 8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9',
};

export function Icon({ name, size = 22 }: { name: keyof typeof icons; size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round"><path d={icons[name]} /></svg>;
}

export function PhotoImage({ photo, alt, className }: { photo: Photo; alt: string; className?: string }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    const objectUrl = URL.createObjectURL(photo.blob);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [photo.blob]);
  return url ? <img className={className} src={url} alt={alt} /> : null;
}

export function BottleArt({ view }: { view: BottleView }) {
  if (view.bottle.photo) return <PhotoImage photo={view.bottle.photo} alt="" className="bottle-photo" />;
  return <div className={`bottle-art art-${view.geometry?.shape ?? 'bordeaux'} tone-${view.product.category ?? 'other'}`} aria-hidden="true">
    <div className="bottle-neck" /><div className="bottle-body"><span className="bottle-label"><i /></span></div>
  </div>;
}

export function BackLink({ href, children }: { href: string; children: ReactNode }) {
  return <a className="back-link" href={href}><Icon name="back" size={16} />{children}</a>;
}

export function Photos({ photos }: { photos: Photo[] }) {
  if (!photos.length) return null;
  return <div className="photo-strip">{photos.map((photo, index) =>
    <PhotoImage key={photo.id} photo={photo} alt={`Foto del record ${index + 1}`} />)}</div>;
}

export function Location({ value }: { value?: string }) {
  return value ? <span className="location"><Icon name="pin" size={15} />{value}</span> : null;
}

export function FilePicker({ onFiles, camera, multiple, disabled, children }: {
  onFiles: (files: File[]) => void; camera?: boolean; multiple?: boolean; disabled?: boolean; children: ReactNode;
}) {
  const input = useRef<HTMLInputElement>(null);
  return <>
    <button className="button secondary" type="button" disabled={disabled} onClick={() => input.current?.click()}>{children}</button>
    <input hidden ref={input} type="file" accept="image/*" capture={camera ? 'environment' : undefined} multiple={multiple}
      onChange={(event) => {
        const files = Array.from(event.currentTarget.files ?? []);
        event.currentTarget.value = '';
        if (files.length) onFiles(files);
      }} />
  </>;
}

export function usePhotoUpload(apply: (photos: Photo[]) => void) {
  const [preparing, setPreparing] = useState(false);
  const [photoError, setPhotoError] = useState('');
  async function upload(files: File[]) {
    setPreparing(true);
    setPhotoError('');
    const photos: Photo[] = [];
    for (const file of files) {
      try { photos.push(await cleanPhoto(file)); }
      catch { setPhotoError('Alguna foto no s’ha pogut obrir. Prova un altre fitxer.'); }
    }
    if (photos.length) apply(photos);
    setPreparing(false);
  }
  return { preparing, photoError, upload };
}

export function ConfirmAction({ label, question, onConfirm }: {
  label: string; question: string; onConfirm: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    dialog.current?.close();
    onConfirm();
  }
  return <>
    <button className="button danger" type="button" onClick={() => dialog.current?.showModal()}>{label}</button>
    <dialog ref={dialog} aria-label={label}>
      <form onSubmit={confirm}>
        <p>{question}</p>
        <div className="actions">
          <button type="button" autoFocus className="button secondary" onClick={() => dialog.current?.close()}>Cancel·la</button>
          <button className="button danger" type="submit">{label}</button>
        </div>
      </form>
    </dialog>
  </>;
}

export function BottleLink({ view, showPhoto = true }: { view: BottleView; showPhoto?: boolean }) {
  const art = showPhoto ? view : { ...view, bottle: { ...view.bottle, photo: undefined } };
  return <a className="bottle-link" href={`#/ampolla/${view.bottle.id}`}>
    <span className="mini-bottle"><BottleArt view={art} /></span>
    <strong>{bottleName(view)}</strong>
    <Icon name="arrow" size={17} />
  </a>;
}
