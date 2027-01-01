import { useEffect, useMemo, useRef } from 'react';
import type { PointerEvent } from 'react';
import { BottleImage } from './BottleImage.tsx';
import { isWaiting, toDrawing, toTurning } from './bottleLook.ts';
import type { Live } from './cellar3d/live.js';
import { keyOf } from './cellar3d/portraits.js';
import { bottleName } from './model.ts';
import type { BottleView } from './model.ts';

const TURNED = 'bottlearium-turned'; // The person already knows that bottles turn.
const EDGE = 24; // Where the phone swipes back.
let shown = false;
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const ease = (t: number) => t * t * (3 - 2 * t);
const known = () => { try { return Boolean(localStorage.getItem(TURNED)); } catch { return false; } };
const learn = () => { try { localStorage.setItem(TURNED, '1'); } catch { /* Shown again next time. */ } };
const idle = (run: () => void) => {
  if (!window.requestIdleCallback) { const id = setTimeout(run, 300); return () => clearTimeout(id); }
  const id = requestIdleCallback(run, { timeout: 1500 });
  return () => cancelIdleCallback(id);
};

type Spin = { speed: number } | { path: (t: number) => number; ms: number; t: number };
type Drag = { id: number; x: number; y: number; at: number; speed: number; turning: boolean };

/** Everything that moves, outside React: the picture stays until the live bottle is there, and again whenever it rests facing front. */
class Turner {
  angle = 0;
  zoom = 1;
  spin?: Spin;
  private live?: Live;
  private asked = false;
  private gone = false;
  private frame = 0;
  private last = 0;
  constructor(private root: HTMLElement, private view: BottleView) {}
  private get box() { return this.root.querySelector<HTMLElement>('.bottle-image')!; }
  get picture() { return this.root.querySelector('img'); }

  async load() {
    if (this.asked || this.gone || !this.picture?.complete) return;
    this.asked = true;
    try {
      const { createLive } = await import('./cellar3d/live.js');
      if (this.gone) return;
      let { view } = this;
      const live = await createLive(toTurning(view), () => !this.gone);
      while (this.view !== view && !this.gone) { view = this.view; await live.renew(toTurning(view)); }
      if (this.gone || !this.picture) { live.dispose(); this.asked = false; return; }
      live.canvas.setAttribute('aria-hidden', 'true');
      live.canvas.addEventListener('webglcontextlost', () => { if (this.live === live) this.rest(); }); // The picture is back; the next touch starts again.
      live.show(this.box, parseFloat(this.picture.style.height));
      this.live = live;
      if (this.angle) this.ask(); else live.draw(0);
    } catch { /* Without WebGL the picture stays. */ }
  }
  /** The label behind was read, or there is none: it changes where it is, even while the person looks at it. */
  async renew(view: BottleView) {
    this.view = view;
    const { live } = this;
    if (!live) return;
    await live.renew(toTurning(view)).catch(() => {});
    if (this.live === live) this.ask();
  }
  /** One look around, to show that it turns and whether there is something behind. */
  async greet() {
    await this.load();
    if (!this.live || this.angle || this.spin || shown || known() || calm()) return;
    shown = true;
    const far = this.live.back ? 1.9 : 1.2;
    this.follow((t) => far * Math.sin(Math.PI * ease(t)) ** 2, 2600);
  }
  follow(path: (t: number) => number, ms: number) { this.spin = { path, ms, t: 0 }; this.ask(); }
  fling(speed: number) { this.spin = { speed }; this.ask(); }
  turn(angle: number) { this.spin = undefined; this.angle = angle; void this.load(); this.ask(); }
  ask() { this.frame ||= requestAnimationFrame(this.draw); }
  private draw = (now: number) => {
    this.frame = 0;
    const live = this.live, dt = Math.min(50, this.last ? now - this.last : 16);
    if (!live || this.gone) return;
    const { spin } = this;
    if (spin && 'path' in spin) {
      spin.t = Math.min(1, spin.t + dt / spin.ms); this.angle = spin.path(spin.t);
      if (spin.t === 1) { this.spin = undefined; this.angle = 0; } // At rest, the picture itself.
    } else if (spin) {
      this.angle += spin.speed * dt; spin.speed *= Math.exp(-dt / 300);
      if (Math.abs(spin.speed) < 5e-5) this.spin = undefined;
    }
    live.draw(this.angle, this.zoom);
    const degrees = Math.round(this.angle * 180 / Math.PI) % 360;
    this.root.setAttribute('aria-valuenow', String((degrees + 360) % 360));
    this.box.classList.toggle('live', this.angle !== 0 || this.zoom !== 1);
    this.last = this.spin ? now : 0;
    if (this.spin) this.ask();
  };
  /** Larger, to read the label in view; the page scrolls as always. */
  closer(on: boolean) {
    const { live, box, root } = this;
    if (!live || on === this.zoom > 1) return;
    if (on) {
      const [bottom, top] = live.label(this.angle), tall = live.canvas.offsetHeight, middle = box.offsetHeight - (bottom + top) / 2 * tall;
      this.zoom = Math.min(3.5, Math.max(1.4, Math.min(root.clientWidth * .94 / box.offsetWidth, root.clientHeight * .92 / ((top - bottom) * tall))));
      box.style.transformOrigin = `50% ${middle}px`;
      box.style.transform = `translateY(${box.offsetHeight / 2 - middle}px) scale(${this.zoom})`;
      box.style.filter = 'none'; // The shadow would grow into a grey cloud.
    } else { this.zoom = 1; box.style.transform = box.style.filter = ''; }
    this.ask();
  }
  private rest() {
    cancelAnimationFrame(this.frame);
    this.closer(false);
    const { live } = this;
    this.live = this.spin = undefined; this.asked = false; this.angle = this.last = 0;
    cancelAnimationFrame(this.frame); this.frame = 0;
    this.root.querySelector('.bottle-image')?.classList.remove('live');
    live?.dispose();
  }
  end() { this.gone = true; this.rest(); }
}

/** The bottle of its page: it turns all the way round, dragged sideways or with the arrows. */
export function BottleTurn({ view }: { view: BottleView }) {
  const root = useRef<HTMLDivElement>(null), turner = useRef<Turner>(undefined);
  const latest = useRef(view);
  latest.current = view;
  const pending = isWaiting(view);
  const key = useMemo(() => `${pending} ${keyOf(toDrawing(view))}`, [view, pending]);
  const back = useMemo(() => JSON.stringify(toTurning(view).appearance?.backLabel), [view]), shownBack = useRef(back);
  useEffect(() => {
    const own = turner.current = new Turner(root.current!, latest.current), element = root.current!;
    let stop: (() => void) | undefined;
    const start = () => { stop ??= idle(() => void own.greet()); };
    if (own.picture?.complete) start(); else element.addEventListener('load', start, true); // Only once the picture is there.
    return () => { element.removeEventListener('load', start, true); stop?.(); own.end(); };
  }, [key]);
  useEffect(() => {
    if (shownBack.current !== back) void turner.current!.renew(latest.current);
    shownBack.current = back;
  }, [back]);

  const drag = useRef<Drag>(undefined), tapped = useRef(0), fingers = useRef(new Map<number, [number, number]>()), apart = useRef(0);
  const spread = () => { const [a, b] = fingers.current.values(); return Math.hypot(a[0] - b[0], a[1] - b[1]); };
  function down(event: PointerEvent<HTMLDivElement>) {
    if (event.button || event.pointerType === 'touch' && (event.clientX < EDGE || event.clientX > innerWidth - EDGE)) return;
    fingers.current.set(event.pointerId, [event.clientX, event.clientY]);
    if (fingers.current.size === 2) apart.current = spread();
    const own = turner.current!;
    if (own.spin) own.turn(own.angle); else void own.load();
    drag.current = fingers.current.size > 1 ? undefined
      : { id: event.pointerId, x: event.clientX, y: event.clientY, at: event.timeStamp, speed: 0, turning: false };
  }
  function move(event: PointerEvent<HTMLDivElement>) {
    const own = turner.current!, now = drag.current;
    if (fingers.current.has(event.pointerId)) fingers.current.set(event.pointerId, [event.clientX, event.clientY]);
    if (fingers.current.size === 2) {
      const ratio = spread() / Math.max(20, apart.current);
      if (ratio > 1.15) own.closer(true); else if (ratio < 0.87) own.closer(false);
      return;
    }
    if (now?.id !== event.pointerId) return;
    const by = event.clientX - now.x;
    if (!now.turning) {
      if (Math.abs(by) < 6 || Math.abs(by) < Math.abs(event.clientY - now.y)) return;
      now.turning = true;
      event.currentTarget.setPointerCapture(event.pointerId);
      learn();
    }
    const angle = by / event.currentTarget.clientWidth / own.zoom * Math.PI * 1.6;
    now.speed = (now.speed + angle / Math.max(1, event.timeStamp - now.at)) / 2;
    now.x = event.clientX; now.at = event.timeStamp;
    own.turn(own.angle + angle);
  }
  function up(event: PointerEvent<HTMLDivElement>) {
    fingers.current.delete(event.pointerId);
    const now = drag.current, own = turner.current!;
    if (now?.id !== event.pointerId) return;
    drag.current = undefined;
    if (event.type === 'pointercancel') return; // The page scrolls.
    if (now.turning) {
      if (!calm() && event.timeStamp - now.at < 80 && Math.abs(now.speed) > 4e-4) own.fling(Math.max(-0.012, Math.min(0.012, now.speed)));
    } else if (Math.hypot(event.clientX - now.x, event.clientY - now.y) > 10) return;
    else if (event.timeStamp - tapped.current < 350) { own.closer(own.zoom === 1); tapped.current = 0; } else tapped.current = event.timeStamp;
  }
  return <div ref={root} className="bottle-turn" tabIndex={0} role="slider" aria-label={`Gira ${bottleName(view)}`} aria-valuemin={0} aria-valuemax={359} aria-valuenow={0}
    onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
    onKeyDown={(event) => {
      const by = { ArrowLeft: -0.26, ArrowRight: 0.26 }[event.key], own = turner.current!;
      if (!by && event.key !== 'Home') return;
      event.preventDefault();
      own.turn(by ? own.angle + by : 0);
      learn();
    }}>
    <BottleImage view={view} />
  </div>;
}
