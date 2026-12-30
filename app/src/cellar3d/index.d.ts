export type CellarShape = 'bordeaux' | 'burgundy' | 'sparkling' | 'round' | 'square' | 'tall';
export type CellarCategory = 'red' | 'white' | 'sparkling' | 'whisky' | 'rum' | 'gin' | 'tequila' | 'vodka' | 'brandy' | 'beer' | 'other';

/** One entry per distinct bottle. Repeated ids are ignored: records belong to the bottle, not to the cellar. */
export type CellarBottle = {
  id: string;
  name: string;
  vintage?: string;
  origin?: string;
  category?: CellarCategory;
  /** Defaults to the usual shape of the category. */
  shape?: CellarShape;
  /** Flat picture of the label only. Without it, a neutral label is drawn from the name. */
  label?: Blob | string;
};
/** Where each bottle rests. Store it and pass it back so nothing moves between visits. */
export type CellarSlots = Record<string, { bay: number; i: number }>;
export type CellarView = 'aisle' | 'near' | 'inspect';

export type CellarOptions = {
  bottles?: readonly CellarBottle[];
  slots?: CellarSlots;
  onSlots?: (slots: CellarSlots) => void;
  /** Selection made by touching the cellar, or lost because the bottle was removed. Not called by select(). */
  onSelect?: (id: string | null) => void;
  onView?: (view: CellarView) => void;
  /** Angle in radians while inspecting. */
  onRotate?: (angle: number) => void;
  onContext?: (state: 'lost' | 'restored') => void;
  /** Overrides the system preference. */
  reducedMotion?: boolean;
  /** CSS pixels covered by the app over the canvas while inspecting. */
  inspectInsets?: () => { top?: number; bottom?: number };
  /** Background of the inspection. */
  background?: string;
  /** URL prefix, ending in "/", that holds cellar/ and tex/. Default "/". */
  assets?: string;
};
export type Cellar = {
  update(bottles: readonly CellarBottle[]): void;
  /** Highlights a bottle and walks up to it. null clears the highlight without moving. */
  select(id: string | null): void;
  /** Opens the given (or selected) bottle under studio light. */
  inspect(id?: string): boolean;
  rotate(angle: number): void;
  /** One step back: inspection, rack, previous spot. false when there is nothing to undo. */
  back(): boolean;
  dispose(): void;
  readonly selected: string | null;
  readonly view: CellarView;
  readonly angle: number;
};
export function hasWebGL(): boolean;
/** Rejects, leaving nothing behind, when WebGL2 or an asset fails. The container needs a size. */
export function createCellar(container: HTMLElement, options?: CellarOptions): Promise<Cellar>;
