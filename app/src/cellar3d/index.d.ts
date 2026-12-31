export type CellarShape = 'bordeaux' | 'burgundy' | 'sparkling' | 'round' | 'square' | 'tall';
export type CellarCategory = 'red' | 'white' | 'sparkling' | 'whisky' | 'rum' | 'gin' | 'tequila' | 'vodka' | 'brandy' | 'beer' | 'other';

/** What was read from the real bottle. Fractions of its height; the label image is unrolled and `width` is the share of the body it covers seen from the front. */
export type CellarLabel = { id?: string; blob: Blob; bottom: number; top: number; width: number; outline?: readonly (readonly (readonly [number, number])[])[] };
export type CellarAppearance = {
  label?: CellarLabel;
  /** The one on the opposite side, only seen while inspecting. Without it there is only glass. */
  backLabel?: CellarLabel;
  profile?: readonly (readonly [number, number])[];
  glass?: string;
  capsule?: string;
  capsuleFrom?: number;
};
/** One entry per distinct bottle. Repeated ids are ignored: records belong to the bottle, not to the cellar. */
export type CellarBottle = {
  id: string;
  name: string;
  vintage?: string;
  origin?: string;
  category?: CellarCategory;
  /** Defaults to the usual shape of the category. */
  shape?: CellarShape;
  /** Fictional bottle: gets a made-up label with its name. Any other one shows plain paper until its real label is there. */
  example?: boolean;
  /** Flat picture of the label only. */
  label?: Blob | string;
  /** Drawn over the shape and colours of the category. Parts that are missing or impossible are ignored. */
  appearance?: CellarAppearance;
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
  /** Half a turn while inspecting: to the back, or to the front again. */
  turn(): void;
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
