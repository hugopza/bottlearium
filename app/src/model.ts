export type Category = 'red' | 'white' | 'sparkling' | 'whisky' | 'rum' | 'gin' | 'tequila' | 'vodka' | 'brandy' | 'beer' | 'other';
export type GeometryFamily = { id: string; shape: 'bordeaux' | 'burgundy' | 'sparkling' | 'round' | 'square' };
export type Product = { id: string; name: string; producer?: string; category?: Category; origin?: string };
export type Edition = { id: string; productId: string; name?: string; vintage?: string };
export type Variant = { id: string; editionId: string; geometryId?: string; volume?: number; abv?: number };
export type Photo = { id: string; blob: Blob };
export type Bottle = { id: string; variantId: string; addedAt: string; photo?: Photo };

export type BottleView = {
  bottle: Bottle;
  product: Product;
  edition: Edition;
  variant: Variant;
  geometry?: GeometryFamily;
};

export type Place = { region: string; exact: string };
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

export type PublicationContent = Pick<Memory, 'title' | 'comment' | 'date' | 'rating' | 'photos'> & { location?: string };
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
  red: 'Vi negre', white: 'Vi blanc', sparkling: 'Escumós', whisky: 'Whisky', rum: 'Rom',
  gin: 'Ginebra', tequila: 'Tequila', vodka: 'Vodka', brandy: 'Brandi', beer: 'Cervesa', other: 'Altres',
};

export function publishableLocation({ region, exact }: Place, precision: Precision) {
  if (precision === 'none') return undefined;
  if (precision === 'region') return region.trim() || undefined;
  return [exact.trim(), region.trim()].filter(Boolean).join(', ') || undefined;
}

export function projectMemory(memory: Memory, precision: Precision): PublicationContent {
  const { title, comment, date, rating, photos } = memory;
  return { title, comment, date, rating, photos, location: publishableLocation(memory.place, precision) };
}

export function bottleName({ product, edition }: BottleView) {
  return [product.name, edition.name, edition.vintage].filter(Boolean).join(' ');
}

export function bottleMetadata({ product, variant }: BottleView) {
  return [product.category && categories[product.category], product.origin, variant.volume && `${variant.volume} ml`]
    .filter(Boolean).join(' · ');
}

export function localDate() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

export function displayDate(value: string) {
  return new Intl.DateTimeFormat('ca', { dateStyle: 'long' }).format(new Date(`${value.slice(0, 10)}T12:00:00`));
}
