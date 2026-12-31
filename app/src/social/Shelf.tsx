import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, MouseEvent, PointerEvent } from 'react';
import { BottleImage } from '../BottleImage.tsx';
import type { BottleView } from '../model.ts';
import { bottleName } from '../model.ts';

const around = 6; // Bottles drawn on each side of the one in the centre.
const places = new Map<string, number>(); // Where each shelf was left.
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** A shelf that slides under a fixed plank. The browser does the scrolling; this only sizes the bottles and names the central one. */
export function Shelf({ id, bottles, hrefOf }: { id: string; bottles: BottleView[]; hrefOf: (view: BottleView) => string }) {
  const track = useRef<HTMLUListElement>(null);
  const drag = useRef<{ x: number; left: number; moved: boolean; speed: number; time: number; lastX: number }>(undefined);
  const dragged = useRef(false);
  const stopGlide = useRef<() => void>(undefined);
  const last = bottles.length - 1;
  const [center, setCenter] = useState(() => Math.min(last, places.get(id) ?? Math.min(2, Math.floor(last / 2))));
  const current = bottles[Math.min(center, last)];

  const step = () => (track.current!.firstElementChild as HTMLElement).offsetWidth;
  const nearest = (left: number) => Math.max(0, Math.min(last, Math.round(left / step())));

  function slideTo(index: number, smooth = true) {
    track.current?.scrollTo({ left: index * step(), behavior: smooth && !still() ? 'smooth' : 'instant' });
  }

  function measure() {
    const list = track.current!;
    const width = step();
    const position = list.scrollLeft / width;
    const middle = nearest(list.scrollLeft);
    if (!still()) {
      for (let index = Math.max(0, middle - around); index <= Math.min(last, middle + around); index++) {
        const near = Math.max(0, 1 - Math.abs(index - position));
        (list.children[index] as HTMLElement).style.setProperty('--near', String(near * near * (3 - 2 * near)));
      }
    }
    places.set(id, middle);
    setCenter(middle);
  }

  useLayoutEffect(() => { slideTo(center, false); measure(); }, [id, bottles.length]);

  useEffect(() => {
    const list = track.current!;
    let frame = 0;
    const onScroll = () => { frame ||= requestAnimationFrame(() => { frame = 0; measure(); }); };
    const onResize = () => { slideTo(places.get(id) ?? 0, false); };
    list.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onResize);
    return () => {
      stopGlide.current?.();
      cancelAnimationFrame(frame);
      list.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onResize);
    };
  }, [id, bottles.length]);

  // Touch scrolls by itself. Only the mouse needs help to drag.
  function onPointerDown(event: PointerEvent) {
    dragged.current = false;
    if (event.pointerType !== 'mouse' || event.button) return;
    drag.current = { x: event.clientX, lastX: event.clientX, left: track.current!.scrollLeft, moved: false, speed: 0, time: event.timeStamp };
  }

  function onPointerMove(event: PointerEvent) {
    const state = drag.current;
    if (!state) return;
    const list = track.current!;
    if (!state.moved) {
      if (Math.abs(event.clientX - state.x) < 5) return;
      state.moved = true;
      dragged.current = true;
      stopGlide.current?.();
      list.setPointerCapture(event.pointerId);
      list.classList.add('dragging');
    }
    const elapsed = Math.max(1, event.timeStamp - state.time);
    state.speed = state.speed * .6 + ((state.lastX - event.clientX) / elapsed) * .4;
    state.lastX = event.clientX;
    state.time = event.timeStamp;
    list.scrollLeft = state.left + state.x - event.clientX;
  }

  function onPointerUp(event: PointerEvent) {
    const state = drag.current;
    drag.current = undefined;
    if (!state?.moved) return;
    const list = track.current!;
    const speed = event.timeStamp - state.time > 80 ? 0 : state.speed;
    slideTo(nearest(list.scrollLeft + speed * 260));
    // Snapping waits for the glide, or it would jump to the nearest bottle.
    const settle = () => {
      clearTimeout(timer);
      list.removeEventListener('scrollend', settle);
      list.classList.remove('dragging');
      stopGlide.current = undefined;
    };
    const timer = window.setTimeout(settle, 700);
    stopGlide.current = settle;
    list.addEventListener('scrollend', settle);
  }

  function cancelDrag() {
    if (drag.current?.moved) track.current?.classList.remove('dragging');
    drag.current = undefined;
  }

  function onClick(event: MouseEvent, index: number) {
    if (!event.detail || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (dragged.current) { event.preventDefault(); return; }
    if (index !== center) { event.preventDefault(); slideTo(index); }
  }

  function onKeyDown(event: KeyboardEvent, index: number) {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const next = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: last }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    if (next < 0 || next > last) return;
    (track.current!.children[next].firstElementChild as HTMLElement).focus({ preventScroll: true });
    slideTo(next);
  }

  return <div className="shelf">
    <ul ref={track} className="shelf-track" onDragStart={(event) => event.preventDefault()}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={cancelDrag}
      onLostPointerCapture={cancelDrag} onPointerLeave={() => { if (!drag.current?.moved) cancelDrag(); }}>
      {bottles.map((view, index) => <li key={view.bottle.id}>
        <a href={hrefOf(view)} tabIndex={index === center ? 0 : -1} aria-label={bottleName(view)} draggable={false}
          onClick={(event) => onClick(event, index)} onKeyDown={(event) => onKeyDown(event, index)}>
          {Math.abs(index - center) <= around && <BottleImage view={view} />}
        </a>
      </li>)}
    </ul>
    <div className="plank" />
    <div className="shelf-name" aria-hidden="true" key={current.bottle.id}>
      <strong>{[current.product.name, current.edition.name].filter(Boolean).join(' ')}</strong>
      <small>{[current.edition.vintage, current.product.origin].filter(Boolean).join(' · ')}</small>
    </div>
  </div>;
}
