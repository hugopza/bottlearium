import { useEffect, useRef, useState } from 'react';
import { toDrawing } from './bottleLook.ts';
import type { Cellar, CellarSlots, CellarView } from './cellar3d/index.js';
import { bottleName } from './model.ts';
import type { BottleView } from './model.ts';
import { Icon } from './ui.tsx';

export type Cellar3DProps = {
  bottles: readonly BottleView[];
  selectedBottleId: string | null;
  onSelect: (bottleId: string | null) => void;
  onOpenBottle: (bottleId: string) => void;
  onShowList: () => void;
  onClose: () => void;
  /** Somebody else's bottles: their places on the shelves are not kept, so they never mix with the user's. */
  visiting?: boolean;
};

// Only the layout of the shelves: losing it moves bottles, never deletes them.
const slotsKey = 'bottlearium-cellar-slots';

function readSlots(): CellarSlots {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(slotsKey) ?? '{}');
    if (!saved || typeof saved !== 'object') return {};
    return Object.fromEntries(Object.entries(saved).filter(([, slot]) => Number.isInteger(slot?.bay) && Number.isInteger(slot?.i)));
  } catch { return {}; }
}

function saveSlots(slots: CellarSlots) {
  try { localStorage.setItem(slotsKey, JSON.stringify(slots)); } catch { /* The cellar works without saved places. */ }
}

export default function Cellar3D({ bottles, selectedBottleId, onSelect, onOpenBottle, onShowList, onClose, visiting }: Cellar3DProps) {
  const container = useRef<HTMLDivElement>(null);
  const actions = useRef<HTMLDivElement>(null);
  const latest = useRef({ bottles, onSelect });
  latest.current = { bottles, onSelect };
  const [cellar, setCellar] = useState<Cellar>();
  const [view, setView] = useState<CellarView>('aisle');
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    let mounted: Cellar | undefined;
    async function load() {
      try {
        const { createCellar, hasWebGL } = await import('./cellar3d/index.js');
        if (!active) return;
        if (!hasWebGL()) { setFailed(true); return; }
        const created = await createCellar(container.current!, {
          bottles: latest.current.bottles.map(toDrawing), slots: visiting ? {} : readSlots(),
          onSlots: (slots) => { if (active && !visiting) saveSlots(slots); },
          onSelect: (id) => { if (active) latest.current.onSelect(id); },
          onView: (next) => { if (active) setView(next); },
          inspectInsets: () => ({ top: 72, bottom: (actions.current?.offsetHeight ?? 0) + 24 }),
        });
        if (!active) { created.dispose(); return; }
        mounted = created;
        setCellar(created);
      } catch {
        if (active) setFailed(true);
      }
    }
    void load();
    return () => { active = false; mounted?.dispose(); };
  }, []);

  useEffect(() => { cellar?.update(bottles.map(toDrawing)); }, [cellar, bottles]);
  useEffect(() => {
    if (cellar && cellar.selected !== selectedBottleId) cellar.select(selectedBottleId);
  }, [cellar, selectedBottleId]);
  // A second tap on the bottle opens it; from the keyboard, its name does, and the arrows turn it.
  useEffect(() => {
    if (!cellar || view !== 'inspect') return;
    const onKeyDown = (event: KeyboardEvent) => {
      const turn = { ArrowLeft: -0.26, ArrowRight: 0.26 }[event.key];
      if (turn) cellar.rotate(cellar.angle + turn); else if (event.key === 'Escape') cellar.back(); else return;
      event.preventDefault();
    };
    addEventListener('keydown', onKeyDown);
    return () => removeEventListener('keydown', onKeyDown);
  }, [cellar, view]);

  if (failed) return <div className="pending-3d">
    <img src="/cellar.webp" alt="" />
    <div><Icon name="cube" size={30} /><p>La vista 3D no està disponible.</p>
      <button className="button primary" onClick={onShowList}>Mostra la llista</button></div>
  </div>;

  const selected = bottles.find(({ bottle }) => bottle.id === selectedBottleId);
  return <div className="cellar-3d">
    <div ref={container} className="cellar-canvas" />
    {!cellar && <p role="status">Carregant la vista 3D…</p>}
    <div className="cellar-top">
      {cellar && view !== 'aisle'
        ? <button className="glass-button" aria-label="Torna" onClick={() => cellar.back()}><Icon name="back" size={18} /></button>
        : <button className="glass-button" aria-label="Tanca" onClick={onClose}><Icon name="close" size={18} /></button>}
    </div>
    <div ref={actions} className="cellar-actions">{cellar && selected && <>
      <button className="cellar-name" aria-label={`${view === 'inspect' ? 'Gira' : 'Inspecciona'} ${bottleName(selected)}`}
        onClick={() => { if (view === 'inspect') cellar.turn(); else cellar.inspect(selected.bottle.id); }}><strong>{bottleName(selected)}</strong></button>
      <div className="actions">
        <button className="button primary" onClick={() => onOpenBottle(selected.bottle.id)}>Veure fitxa</button>
      </div>
    </>}</div>
  </div>;
}
