export type CellarShape = 'bordeaux' | 'burgundy' | 'sparkling' | 'round' | 'square' | 'tall';
export type CellarCategory = 'red' | 'white' | 'rose' | 'sparkling' | 'sweet' | 'whisky' | 'rum' | 'gin' | 'tequila' | 'vodka' | 'brandy' | 'beer' | 'other';

/** What was read from the real bottle. Fractions of its height; the label image is unrolled and `width` is the share of the body it covers seen from the front. */
export type CellarLabel = { id?: string; blob: Blob; bottom: number; top: number; width: number; outline?: readonly (readonly (readonly [number, number])[])[] };
export type CellarAppearance = {
  label?: CellarLabel;
  /** The one on the opposite side, only seen when it turns. Without it there is only glass. */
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
export type CellarView = 'aisle' | 'near';

export type CellarOptions = {
  bottles?: readonly CellarBottle[];
  slots?: CellarSlots;
  onSlots?: (slots: CellarSlots) => void;
  /** Selection made by touching the cellar, or lost because the bottle was removed. Not called by select(). */
  onSelect?: (id: string | null) => void;
  onView?: (view: CellarView) => void;
  /** The bottle already chosen was touched again. */
  onOpen?: (id: string) => void;
  onContext?: (state: 'lost' | 'restored') => void;
  /** Overrides the system preference. */
  reducedMotion?: boolean;
  /** URL prefix, ending in "/", that holds cellar/ and tex/. Default "/". */
  assets?: string;
};
export type Cellar = {
  update(bottles: readonly CellarBottle[]): void;
  /** Highlights a bottle and walks up to it. null clears the highlight without moving. */
  select(id: string | null): void;
  /** One step back: rack, previous spot. false when there is nothing to undo. */
  back(): boolean;
  dispose(): void;
  readonly selected: string | null;
  readonly view: CellarView;
};
export function hasWebGL(): boolean;
/** Rejects, leaving nothing behind, when WebGL2 or an asset fails. The container needs a size. */
export function createCellar(container: HTMLElement, options?: CellarOptions): Promise<Cellar>;
