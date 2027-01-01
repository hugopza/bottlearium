import { publicPlace } from './place/place.ts';
import type { Point, PublicPlace } from './place/place.ts';

export type Category = 'red' | 'white' | 'rose' | 'sparkling' | 'sweet' | 'whisky' | 'rum' | 'gin' | 'tequila' | 'vodka' | 'brandy' | 'beer' | 'other';
export type GeometryFamily = { id: string; shape: 'bordeaux' | 'burgundy' | 'sparkling' | 'round' | 'square' };
export type Product = { id: string; name: string; producer?: string; category?: Category; origin?: string };
export type Edition = { id: string; productId: string; name?: string; vintage?: string };
export type Variant = { id: string; editionId: string; geometryId?: string; volume?: number; abv?: number };
export type Photo = { id: string; blob: Blob };
/** A real label, flattened and seen from the front, and where it sits: fractions of the bottle's height (from the base) and of its body width. */
export type LabelPicture = Photo & { bottom: number; top: number; width: number; /** Closed outlines of a label that is not a rectangle, as fractions of the picture from its top left corner. Outside them there is glass. */ outline?: [number, number][][] };
/** The front of the foil of a sparkling wine, unrolled (2.5 radians). Heights are fractions of the bottle's height. */
export type NeckPicture = Photo & { bottom: number; top: number; /** Its lower edge, from left to right. */ edge: number[]; /** From the base up: [height, #rrggbb]. */ colours: [number, string][] };
/** What the drawn bottle copies from the real one. Read from the photo; every part is optional, and only reliable parts are kept. */
export type Appearance = {
  label?: LabelPicture;
  /** The one behind. Its height and size on the bottle are estimated: no photo shows them. Turned to the reader, not mirrored. */
  backLabel?: LabelPicture;
  /** Outline from the base to the top: [height, radius], both as fractions of the bottle's height. */
  profile?: [number, number][];
  /** Colours as #rrggbb, without the light of the room. */
  glass?: string;
  capsule?: string;
  /** Where the capsule starts, as a fraction of the bottle's height. */
  capsuleFrom?: number;
  /**
   * The foil of a sparkling wine as the photo shows it, from the front: what is printed on it, with its lower edge cut out.
   * It stays on this device: the account does not keep it, and without it the foil has only the colour of the capsule.
   */
  neck?: NeckPicture;
};
export type Bottle = { id: string; variantId: string; addedAt: string; /** The original picture stays with its owner; others only see the appearance. */ photo?: Photo; /** Close pictures of the labels, as private as the photo. */ labels?: { front?: Photo; back?: Photo }; /** The photo of the back whose label was already looked for, found or not. */ backRead?: string; appearance?: Appearance; /** The picture of its label is still on its way from the account. */ labelComing?: boolean; canonicalId?: string; /** Place on the shelf of favourites, from 0. */ favorite?: number };

export type BottleView = {
  bottle: Bottle;
  product: Product;
  edition: Edition;
  variant: Variant;
  geometry?: GeometryFamily;
};

export type Place = {
  region: string; exact: string;
  /** Chosen on the map. Others only receive it with the precision 'exact'. */
  point?: Point;
  /** The piece of map seen when choosing it. It never leaves this device. */
  picture?: Blob;
};
export type Precision = 'none' | 'region' | 'exact';
export type Audience = 'followers' | 'public';
export type Sharing = { audience: Audience; precision: Precision };

export type Memory = {
  id: string;
  bottleId: string;
  title: string;
  comment: string;
  date: string;
  place: Place;
  rating?: number;
  photos: Photo[];
};

export type PublicationContent = Pick<Memory, 'title' | 'comment' | 'date' | 'rating' | 'photos'> & {
  location?: string;
  /** The same place in parts, to show it on a map: also reduced to the precision. */
  where?: PublicPlace;
};
export type Publication = {
  id: string;
  memoryId: string;
  bottleId: string;
  publishedAt: string;
  sharing: Sharing;
  content: PublicationContent;
};

export type PublicationChange = { token: string; sharing: Sharing | null };
export type MemoryEntry = Memory & { pending?: PublicationChange };

export const categories: Record<Category, string> = {
  red: 'Vi negre', white: 'Vi blanc', rose: 'Vi rosat', sparkling: 'Escumós', sweet: 'Vi dolç', whisky: 'Whisky', rum: 'Rom',
  gin: 'Ginebra', tequila: 'Tequila', vodka: 'Vodka', brandy: 'Brandi', beer: 'Cervesa', other: 'Altres',
};

export function publishableLocation({ region, exact }: Place, precision: Precision) {
  if (precision === 'none') return undefined;
  if (precision === 'region') return region.trim() || undefined;
  return [exact.trim(), region.trim()].filter(Boolean).join(', ') || undefined;
}

export function projectMemory(memory: Memory, precision: Precision): PublicationContent {
  const { title, comment, date, rating, photos } = memory;
  const where = publicPlace(memory.place, precision);
  return { title, comment, date, rating, photos, location: publishableLocation(memory.place, precision), ...(where && { where }) };
}

export function bottleName({ product, edition }: BottleView) {
  return [product.name, edition.name, edition.vintage].filter(Boolean).join(' ');
}

function identity({ product, edition, variant }: BottleView) {
  return [product.name, product.producer, edition.name, edition.vintage, variant.volume].map((value) => {
    const text = String(value ?? '').trim();
    return text ? text.toLowerCase().normalize('NFD').replace(/[\p{M}\p{P}\s]/gu, '') : undefined;
  });
}

export function bottleIdentityKey(view: BottleView) {
  return JSON.stringify(identity(view));
}

export function bottleMatch(draft: BottleView, other: BottleView): 'exact' | 'possible' | undefined {
  const [name, ...fields] = identity(draft);
  const [otherName, ...otherFields] = identity(other);
  if (name === undefined || name !== otherName) return;
  if (fields.every((value, index) => value === otherFields[index])) {
    const { category } = draft.product;
    const { abv } = draft.variant;
    if (category && other.product.category && category !== other.product.category) return 'possible';
    if (abv != null && other.variant.abv != null && abv !== other.variant.abv) return 'possible';
    return 'exact';
  }
  if (fields.every((value, index) => value === undefined || otherFields[index] === undefined || value === otherFields[index])) {
    return 'possible';
  }
}

export function bottleMetadata({ product, variant }: BottleView) {
  return [product.category && categories[product.category], product.origin, variant.volume && `${variant.volume} ml`]
    .filter(Boolean).join(' · ');
}

export function localDate() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

/** What is not a date, for example with a year of five digits, is shown as it is: formatting it would throw and leave the page blank. */
export function displayDate(value: string) {
  const date = new Date(`${value.slice(0, 10)}T12:00:00`);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat('ca', { dateStyle: 'long' }).format(date);
}
