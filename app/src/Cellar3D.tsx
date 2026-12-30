import type { BottleView } from './model.ts';
import { Icon } from './ui.tsx';

export type Cellar3DProps = {
  bottles: readonly BottleView[];
  selectedBottleId: string | null;
  onSelect: (bottleId: string | null) => void;
  onOpenBottle: (bottleId: string) => void;
  onShowList: () => void;
};

export default function Cellar3D({ onShowList }: Cellar3DProps) {
  return <div className="pending-3d">
    <img src="/cellar.svg" alt="" />
    <div><Icon name="cube" size={30} /><p>La vista 3D encara no està disponible.</p>
      <button className="button primary" onClick={onShowList}>Mostra la llista</button></div>
  </div>;
}
