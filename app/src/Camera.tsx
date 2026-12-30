import { useEffect, useRef, useState } from 'react';
import type { Photo } from './model.ts';
import { capturePhoto } from './photos.ts';
import { Icon } from './ui.tsx';

let opening: Promise<MediaStream> | undefined;

export function Camera({ onPhoto, onClose }: {
  onPhoto: (photo: Photo) => void; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const stop = useRef<() => void>(() => {});
  const capturing = useRef(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');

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

    function release() {
      generation++;
      stream?.getTracks().forEach((track) => track.stop());
      stream = undefined;
      preview.srcObject = null;
      setReady(false);
    }

    function canOpen() {
      return active && pageActive && !capturing.current && !document.hidden && location.hash === route;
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

    stop.current = halt;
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

  function close() {
    stop.current();
    onClose();
  }

  async function takePhoto() {
    const preview = video.current;
    if (capturing.current || !preview?.srcObject || !preview.videoWidth) return;
    capturing.current = true;
    const route = location.hash;
    const photo = capturePhoto(preview);
    stop.current();
    try {
      const captured = await photo;
      if (preview.isConnected && location.hash === route) onPhoto(captured);
    } catch {
      if (preview.isConnected && location.hash === route) {
        setError('No s’ha pogut fer la foto.');
      }
    }
  }

  return <dialog ref={dialog} className="camera" aria-label="Escaneja" onCancel={(event) => {
    event.preventDefault();
    close();
  }}>
    <video ref={video} hidden={!!error} autoPlay playsInline muted onPlaying={(event) => setReady(Boolean(event.currentTarget.srcObject))} />
    <button type="button" className="glass-button camera-close" aria-label="Tanca" onClick={close}><Icon name="close" size={18} /></button>
    {error ? <p role="alert" className="status-panel" style={{ margin: '40vh 16px 0' }}>{error}</p> : <>
      <p className="camera-hint">Deixa l’ampolla sobre una taula, sense agafar-la</p>
      <button type="button" className="camera-shutter" aria-label="Fes la foto" disabled={!ready} onClick={() => void takePhoto()} />
    </>}
  </dialog>;
}
