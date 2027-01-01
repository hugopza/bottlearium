import { useEffect, useRef, useState } from 'react';
import type { Photo } from './model.ts';
import { fetchModels } from './models.ts';
import { capturePhoto, nextScan, scanTitles } from './photos.ts';
import type { ScanKind, ScanPhotos } from './photos.ts';
import { ScanStrip } from './ScanPhotos.tsx';
import { Icon } from './ui.tsx';

let opening: Promise<MediaStream> | undefined;

const blink = 420; // Long enough to see that the picture was taken.

/** One camera for the three pictures. With `only`, it takes that one again and ends. */
export function Camera({ photos, only, onPhoto, onDone, onClose }: {
  photos: ScanPhotos; only?: ScanKind; onPhoto: (kind: ScanKind, photo: Photo) => void; onDone: () => void; onClose: () => void;
}) {
  const [kind, setKind] = useState<ScanKind>(() => only ?? nextScan(photos) ?? 'whole');
  const [noBack, setNoBack] = useState(false);
  const [taken, setTaken] = useState(0);
  const guide = useRef<HTMLDivElement>(null);
  const finder = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const capturing = useRef(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const preview = video.current!;
    const modal = dialog.current!;
    const route = location.hash;
    let active = true;
    let pageActive = true;
    let pending = false;
    let generation = 0;
    let stream: MediaStream | undefined;
    modal.showModal();
    fetchModels();
    modal.focus(); // Not the close button, which would open with a ring around it.

    function release() {
      generation++;
      stream?.getTracks().forEach((track) => track.stop());
      stream = undefined;
      preview.srcObject = null;
      setReady(false);
    }

    function canOpen() {
      return active && pageActive && !document.hidden && location.hash === route;
    }

    async function open() {
      if (!canOpen() || stream || pending) return;
      pending = true;
      if (opening) {
        await opening.catch(() => {});
        pending = false;
        void open();
        return;
      }
      const current = generation;
      try {
        opening = navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } },
          audio: false,
        });
        const opened = await opening;
        if (!canOpen() || current !== generation) {
          opened.getTracks().forEach((track) => track.stop());
          return;
        }
        stream = opened;
        preview.srcObject = opened;
      } catch {
        if (canOpen() && current === generation) {
          active = false;
          setError('No es pot obrir la càmera.');
        }
      } finally {
        opening = undefined;
        pending = false;
        if (current !== generation) void open();
      }
    }

    function onVisibility() {
      if (document.hidden) release();
      else void open();
    }
    function onPageHide() { pageActive = false; release(); }
    function onPageShow() { pageActive = true; void open(); }
    function onRoute() { if (location.hash !== route) halt(); }
    function halt() { active = false; release(); }

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('pageshow', onPageShow);
    window.addEventListener('hashchange', onRoute);
    void open();
    return () => {
      halt();
      modal.close();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pageshow', onPageShow);
      window.removeEventListener('hashchange', onRoute);
    };
  }, []);

  function skipBack() {
    setNoBack(true);
    const next = nextScan(photos, true);
    if (next) setKind(next);
    else onDone();
  }

  async function takePhoto() {
    const preview = video.current;
    if (capturing.current || !preview?.srcObject || !preview.videoWidth) return;
    capturing.current = true;
    const route = location.hash;
    const here = () => preview.isConnected && location.hash === route;
    // A label fills the picture, with some air around the guide; the bottle needs everything in view.
    const view = finder.current!.getBoundingClientRect();
    const { top, height } = guide.current!.getBoundingClientRect();
    const margin = height * .1;
    const area = kind === 'whole' ? view : new DOMRect(view.left, Math.max(view.top, top - margin), view.width, Math.min(view.bottom, top + height + margin) - Math.max(view.top, top - margin));
    const captured = capturePhoto(preview, area);
    const next = only ? undefined : nextScan({ ...photos, [kind]: true }, noBack);
    setFailed(false);
    setTaken((count) => count + 1);
    try {
      const [photo] = await Promise.all([captured, new Promise((resolve) => setTimeout(resolve, blink))]);
      if (!here()) return;
      onPhoto(kind, photo);
      if (next) setKind(next);
      else onDone();
    } catch {
      if (here()) setFailed(true);
    } finally { capturing.current = false; }
  }

  const { full } = scanTitles[kind];
  return <dialog ref={dialog} className="camera" tabIndex={-1} aria-label="Escaneja" onCancel={(event) => {
    event.preventDefault();
    onClose();
  }}>
    <header>
      <p role="status">{!error && (failed ? 'No s’ha pogut fer la foto.' : full)}</p>
      <button type="button" className="glass-button" aria-label="Tanca" onClick={onClose}><Icon name="close" size={18} /></button>
    </header>
    <div ref={finder} className="finder">
      <video ref={video} hidden={!!error} autoPlay playsInline muted onPlaying={(event) => setReady(Boolean(event.currentTarget.srcObject))} />
      {error ? <p role="alert">{error}</p> : <div ref={guide} className={`guide ${kind === 'whole' ? 'bottle' : kind === 'back' ? 'label back' : 'label'}`} aria-hidden="true">
        {kind === 'whole' && <svg viewBox="0 0 100 330"><path d="M38 6q0-4 4-4h16q4 0 4 4v84c0 26 33 24 33 62v164q0 12-12 12H17q-12 0-12-12V152c0-38 33-36 33-62z" /></svg>}
      </div>}
      {taken > 0 && <span key={taken} className="blink" />}
    </div>
    <footer hidden={!!error}>
      <ScanStrip photos={photos} current={kind} disabled={!!only} onSelect={(chosen) => { if (!capturing.current) setKind(chosen); }} />
      <div className="camera-controls">
        <button type="button" className="camera-shutter" aria-label="Fes la foto" disabled={!ready} onClick={() => void takePhoto()} />
        {kind === 'back' && !only && !photos.back && <button type="button" className="camera-skip" onClick={() => { if (!capturing.current) skipBack(); }}>Salta</button>}
      </div>
    </footer>
  </dialog>;
}
