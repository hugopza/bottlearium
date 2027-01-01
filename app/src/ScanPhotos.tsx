import { useRef, useState } from 'react';
import { scanKinds, scanTitles } from './photos.ts';
import type { ScanKind, ScanPhotos } from './photos.ts';
import { Sheet } from './social/parts.tsx';
import { PhotoImage } from './ui.tsx';

/** The three pictures of a bottle, small. Touching one takes it again. */
export function ScanStrip({ photos, current, disabled, onSelect }: {
  photos: ScanPhotos; current?: ScanKind; disabled?: boolean; onSelect: (kind: ScanKind) => void;
}) {
  return <div className="scan-strip">{scanKinds.map((kind) => {
    const photo = photos[kind];
    return <button key={kind} type="button" disabled={disabled} aria-current={current === kind ? 'step' : undefined}
      aria-label={`${scanTitles[kind].full}: ${photo ? 'repeteix la foto' : 'fes la foto'}`} onClick={() => onSelect(kind)}>
      <span className={`scan-thumb ${kind}`} key={photo?.id}>{photo ? <PhotoImage photo={photo} alt="" /> : <i />}</span>
      <small>{scanTitles[kind].short}</small>
    </button>;
  })}</div>;
}

/** The same strip for a saved bottle, whose pictures can also come from the gallery or be removed. */
export function EditScanStrip({ photos, disabled, onCamera, onFile, onRemove }: {
  photos: ScanPhotos; disabled: boolean; onCamera: (kind: ScanKind) => void; onFile: (kind: ScanKind, file: File) => void; onRemove: (kind: ScanKind) => void;
}) {
  const [open, setOpen] = useState<ScanKind>();
  const target = useRef<ScanKind>('whole');
  const input = useRef<HTMLInputElement>(null);
  return <>
    <ScanStrip photos={photos} disabled={disabled} onSelect={setOpen} />
    <input hidden ref={input} type="file" accept="image/*" onChange={(event) => {
      const file = event.currentTarget.files?.[0];
      event.currentTarget.value = '';
      if (file) onFile(target.current, file);
    }} />
    {open && <Sheet title={scanTitles[open].full} onClose={() => setOpen(undefined)} items={[
      { label: 'Càmera', onSelect: () => onCamera(open) },
      { label: 'Galeria', atOnce: true, onSelect: () => { target.current = open; input.current?.click(); } },
      ...(photos[open] ? [{ label: 'Treu la foto', danger: true, onSelect: () => onRemove(open) }] : []),
    ]} />}
  </>;
}
