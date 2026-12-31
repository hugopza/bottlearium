import { memo, useEffect, useId, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { BottleImage } from './BottleImage.tsx';
import { bottleName } from './model.ts';
import type { BottleView, Photo } from './model.ts';
import { cleanPhoto } from './photos.ts';
import { goBack } from './social/nav.ts';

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
  bell: 'M6 10a6 6 0 0 1 12 0c0 4.500 2 6.500 2 6.500H4s2-2 2-6.500Z M10 20a2.300 2.300 0 0 0 4 0',
  camera: 'M3 7h4l2-3h6l2 3h4v13H3z M16 13a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  image: 'M3 4h18v16H3z M3 17l5-5 4 4 4-5 5 5M8 8h.1',
  pin: 'M19 10c0 5-7 11-7 11s-7-6-7-11a7 7 0 0 1 14 0Z M14 10a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z',
  book: 'M5 3h14v18H5z M8 8h8M8 12h8M8 16h5',
  close: 'm6 6 12 12M18 6 6 18',
  heart: 'M12 20s-7.5-4.6-9-9.300C2 7 4.5 4.5 7.2 4.500c2 0 3.7 1.1 4.8 3 1.1-1.9 2.8-3 4.8-3C19.5 4.5 22 7 21 10.7 19.5 15.4 12 20 12 20Z',
  chat: 'M20.5 11.500a8 8 0 0 1-11.7 7.100L4 20l1.4-4.600A8 8 0 1 1 20.5 11.500Z',
  save: 'M6 4h12v16l-6-4.500L6 20Z',
  star: 'm12 3.5 2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.900L3.5 9.700l5.9-.8Z',
  more: 'M5.5 12h.01M12 12h.01M18.5 12h.01',
  lock: 'M6 11h12v9H6z M8.5 11V8a3.5 3.5 0 0 1 7 0v3',
  up: 'M12 19V5m-6 6 6-6 6 6',
  grip: 'M5 9h14M5 15h14',
  locate: 'M20.500 3.500 3.500 10.700l7.300 2.500 2.500 7.300Z',
  minus: 'M6 12h12',
  edit: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4',
  cube: 'm12 3 8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9',
};

export function Icon({ name, size = 22 }: { name: keyof typeof icons; size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round"><path d={icons[name]} /></svg>;
}

export function PhotoImage({ photo, alt, className }: { photo: Photo; alt: string; className?: string }) {
  const [source, setSource] = useState<{ blob: Blob; url: string }>();
  useEffect(() => {
    const objectUrl = URL.createObjectURL(photo.blob);
    setSource({ blob: photo.blob, url: objectUrl });
    return () => URL.revokeObjectURL(objectUrl);
  }, [photo.blob]);
  return source?.blob === photo.blob ? <img className={className} src={source.url} alt={alt} /> : null;
}

export const BottleArt = memo(function BottleArt({ view }: { view: BottleView }) {
  return <BottleImage view={view} />;
});

export function BackLink({ href, className = 'back-link', children }: { href: string; className?: string; children?: ReactNode }) {
  return <a className={className} href={href} aria-label="Torna" onClick={(event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.defaultPrevented) return;
    event.preventDefault();
    goBack(href);
  }}><Icon name="back" />{children}</a>;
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
  const uploading = useRef(false);
  const [preparing, setPreparing] = useState(false);
  const [photoError, setPhotoError] = useState('');
  async function upload(files: File[]) {
    if (uploading.current) return;
    uploading.current = true;
    setPreparing(true);
    setPhotoError('');
    const photos: Photo[] = [];
    try {
      for (const file of files) {
        try { photos.push(await cleanPhoto(file)); }
        catch { setPhotoError('Alguna foto no s’ha pogut obrir. Prova un altre fitxer.'); }
      }
      if (photos.length) apply(photos);
    } finally {
      uploading.current = false;
      setPreparing(false);
    }
  }
  return { preparing, photoError, upload };
}

export function ConfirmDialog({ label, question, onConfirm, onClose, children }: {
  label: string; question: string; onConfirm: () => void; onClose: () => void; children?: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const description = useId();
  useEffect(() => { dialog.current?.showModal(); }, []);
  function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dialog.current?.open) return;
    dialog.current.close();
    onConfirm();
  }
  return <dialog className="confirm-dialog" ref={dialog} aria-label={label} aria-describedby={description} onClose={onClose}>
    <form onSubmit={confirm}>
      <p id={description}>{question}</p>
      {children}
      <div className="actions">
        <button type="button" autoFocus className="button secondary" onClick={() => dialog.current?.close()}>Cancel·la</button>
        <button className="button danger" type="submit">{label}</button>
      </div>
    </form>
  </dialog>;
}

export function ConfirmAction({ label, question, onConfirm }: { label: string; question: string; onConfirm: () => void }) {
  const [open, setOpen] = useState(false);
  return <>
    <button className="button danger" type="button" aria-haspopup="dialog" onClick={(event) => {
      event.currentTarget.focus({ preventScroll: true });
      setOpen(true);
    }}>{label}</button>
    {open && <ConfirmDialog label={label} question={question} onConfirm={onConfirm} onClose={() => setOpen(false)} />}
  </>;
}

export function BottleLink({ view }: { view: BottleView }) {
  return <a className="bottle-link" href={`#/ampolla/${view.bottle.id}`}>
    <span className="mini-bottle"><BottleArt view={view} /></span>
    <strong>{bottleName(view)}</strong>
    <Icon name="arrow" size={17} />
  </a>;
}
