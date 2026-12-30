import { useEffect, useMemo, useRef, useState } from 'react';
import { isBeingRead, toDrawing } from './bottleLook.ts';
import { keyOf, outline, ready, request } from './cellar3d/portraits.js';
import './cellar3d/portraits.css';
import type { BottleView } from './model.ts';

/** The bottle, cut out. The box is as tall as the tallest bottle, so equal boxes keep real relative sizes. */
export function BottleImage({ view, className, alt = '' }: { view: BottleView; className?: string; alt?: string }) {
  const bottle = useMemo(() => toDrawing(view), [view]), pending = isBeingRead(view);
  const key = keyOf(bottle);
  const shapeOf = useMemo(() => outline(bottle), [bottle]);
  const box = useRef<HTMLSpanElement>(null);
  const [drawn, setDrawn] = useState<{ key: string; url?: string }>();
  const url = pending ? undefined : drawn?.key === key ? drawn.url : ready(key);

  useEffect(() => {
    if (pending) return;
    let release: (() => void) | undefined;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) release ??= request(key, bottle, (next) => setDrawn({ key, url: next }));
      else if (!ready(key)) { release?.(); release = undefined; }
    }, { rootMargin: '200px' });
    observer.observe(box.current!);
    return () => { observer.disconnect(); release?.(); };
  }, [key, pending]);

  // Without WebGL the plain drawing stays in colour; while the photos are read or the picture is drawn it is only a shadow of the bottle.
  const waiting = pending || drawn?.key !== key;
  const size = { height: `${shapeOf.height * 100}%` };
  return <span ref={box} className={`bottle-image ${className ?? ''}`} style={{ aspectRatio: shapeOf.ratio }}>
    {url ? <img src={url} alt={alt} style={size} draggable={false} /> : <svg viewBox={shapeOf.viewBox} style={size} className={waiting ? 'waiting' : undefined}
      role={alt ? 'img' : undefined} aria-label={alt || undefined} aria-hidden={alt ? undefined : true}>
      <path d={shapeOf.body} fill={shapeOf.fill} /><rect {...shapeOf.cap} rx={1.5} /><rect {...shapeOf.label} />
    </svg>}
  </span>;
}
