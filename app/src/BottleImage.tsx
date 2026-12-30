import { useEffect, useMemo, useRef, useState } from 'react';
import { keyOf, outline, ready, request } from './cellar3d/portraits.js';
import './cellar3d/portraits.css';
import type { BottleView } from './model.ts';

/**
 * The bottle, cut out. The box is as tall as the tallest bottle, so equal boxes keep real relative sizes.
 * `picture` is a finished cut-out, tight to the bottle: it takes the place of the drawing.
 */
export function BottleImage({ view, className, alt = '', picture }: { view: BottleView; className?: string; alt?: string; picture?: Blob }) {
  const { product: { name, origin, category }, edition: { vintage }, geometry } = view;
  const shape = geometry?.shape, { appearance } = view.bottle;
  const bottle = useMemo(() => ({ id: '', name, vintage, origin, category, shape, appearance }), [name, vintage, origin, category, shape, appearance]);
  const key = keyOf(bottle);
  const shapeOf = useMemo(() => outline(bottle), [bottle]);
  const box = useRef<HTMLSpanElement>(null);
  const [drawn, setDrawn] = useState<{ key: string; url: string }>();
  const [given, setGiven] = useState<string>();
  const url = picture ? given : drawn?.key === key ? drawn.url : ready(key);

  useEffect(() => {
    if (!picture) return;
    const link = URL.createObjectURL(picture);
    setGiven(link);
    return () => { URL.revokeObjectURL(link); setGiven(undefined); };
  }, [picture]);

  useEffect(() => {
    if (picture) return;
    let release: (() => void) | undefined;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) release ??= request(key, bottle, (next) => setDrawn({ key, url: next }));
      else if (!ready(key)) { release?.(); release = undefined; }
    }, { rootMargin: '200px' });
    observer.observe(box.current!);
    return () => { observer.disconnect(); release?.(); };
  }, [key, picture]);

  const size = { height: `${shapeOf.height * 100}%` };
  return <span ref={box} className={`bottle-image ${className ?? ''}`} style={{ aspectRatio: shapeOf.ratio }}>
    {url ? <img src={url} alt={alt} style={size} draggable={false} /> : <svg viewBox={shapeOf.viewBox} style={size}
      role={alt ? 'img' : undefined} aria-label={alt || undefined} aria-hidden={alt ? undefined : true}>
      <path d={shapeOf.body} fill={shapeOf.fill} /><rect {...shapeOf.cap} rx={1.5} /><rect {...shapeOf.label} />
    </svg>}
  </span>;
}
