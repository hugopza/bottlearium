// Proposes the category when the label does not say it: from the grape or the denomination, or from the glass.
import type { Appearance, Category } from '../model.ts';
import { sweetness } from '../reader/fields.ts';
import { appears, plain } from '../reader/text.ts';
import type { Field, Line, Reading } from '../reader/types.ts';

type Kind = 'red' | 'white' | 'sparkling';

// Grapes that give one colour of wine. Garnatxa and pinot need their surname; moscatell may be sweet, dry or sparkling.
const GRAPES: Record<'red' | 'white', string[]> = {
  white: ['verdejo', 'albarino', 'godello', 'macabeu', 'macabeo', 'viura', 'xarel lo', 'xarello', 'parellada', 'chardonnay', 'sauvignon blanc', 'riesling',
    'gewurztraminer', 'viognier', 'treixadura', 'picapoll', 'pinot grigio', 'pinot gris', 'pinot blanc', 'weissburgunder', 'grauburgunder', 'silvaner', 'gruner veltliner', 'chenin blanc', 'garnatxa blanca', 'garnacha blanca', 'grenache blanc', 'vermentino'],
  red: ['tempranillo', 'ull de llebre', 'cabernet', 'merlot', 'syrah', 'shiraz', 'carinyena', 'monastrell', 'mourvedre', 'malbec', 'primitivo', 'zinfandel',
    'nebbiolo', 'sangiovese', 'mencia', 'bobal', 'tannat', 'touriga nacional', 'carmenere', 'pinot noir', 'garnatxa negra', 'garnacha tinta', 'grenache noir'],
};
// Denominations that are (almost) always one kind.
const PLACES: Record<Kind, string[]> = {
  white: ['rueda', 'rias baixas', 'chablis', 'sancerre', 'vinho verde', 'txakoli', 'getariako txakolina', 'soave', 'mosel', 'vernaccia di san gimignano', 'gavi', 'muscadet', 'pouilly fume', 'meursault', 'entre deux mers'],
  red: ['pomerol', 'saint emilion', 'st emilion', 'medoc', 'haut medoc', 'pauillac', 'margaux', 'barolo', 'barbaresco', 'brunello di montalcino', 'chianti', 'valpolicella', 'amarone', 'beaujolais', 'fitou', 'gigondas', 'madiran', 'cahors', 'saumur champigny', 'saint estephe', 'saint julien', 'bardolino', 'montepulciano d abruzzo', 'primitivo di manduria'],
  sparkling: ['corpinnat', 'franciacorta', 'clairette de die', 'asti', 'prosecco', 'lambrusco', 'sekt', 'schaumwein', 'classic penedes', 'metode tradicional', 'metodo tradicional', 'methode traditionnelle', 'metodo classico'],
};
const PINK = /(^| )(rosat|rosado|rosada|rose|rosato|clarete|blush|blanc de noirs?)( |$)/;
const OTHER = /(^| )(licor|liqueur|vermut|vermouth|vermu|ratafia|sangria|sake|sidra|cider|cidre|vi dolc|vino dulce|vin doux|ranci|rancio)( |$)/;
// Long enough to be told apart even when the reader has run words together.
const SPIRITS: [Category, RegExp][] = [['vodka', /vodka/], ['whisky', /whiske?y|bourbon/], ['tequila', /tequila|mezcal/], ['brandy', /brandy|cognac|armagnac/]];
const WINE = /(^| )(vi|vino|vin|wine|celler|bodegas?|chateau|domaine|cantina|winery|denominacio|denominacion|appellation|denominazione|geografica protetta|d\.?o\.?c?\.?a?|a\.?o\.?[cp]\.?|igp|igt|docg)( |\.|$)/;
const SPIRIT_PLACES = ['Speyside', 'Islay', 'Highlands', 'Kentucky', 'Cognac', 'Armagnac', 'Jamaica', 'Antilles'];

/** Hue in degrees, saturation and brightness from 0 to 1. */
function shade(color: string) {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16) / 255), high = Math.max(r, g, b), low = Math.min(r, g, b), range = high - low;
  const hue = !range ? 0 : high === r ? 60 * ((g - b) / range) : high === g ? 60 * (2 + (b - r) / range) : 60 * (4 + (r - g) / range);
  return { hue: (hue + 360) % 360, saturation: high ? range / high : 0, brightness: high };
}

/**
 * `reading` is what the label reader found, with the lines of the back label added when there is one. Always to be
 * reviewed by the user; nothing when the category is written, or when the signs are missing or disagree.
 */
export function suggestCategory({ fields, lines }: Pick<Reading, 'fields' | 'lines'>, appearance?: Appearance): Field<Category> | undefined {
  if (fields.category) return;
  const propose = (value: Category, confidence: number): Field<Category> => ({ value, confidence, review: true });
  const read = lines.filter((line: Line) => line.score >= 0.75).map(({ text }) => plain(text)), all = read.join(' ').replace(/[.,]/g, ' ').replace(/ +/g, ' ');
  for (const [value, pattern] of SPIRITS) if (pattern.test(all.replace(/ /g, ''))) return propose(value, 0.8);
  const glass = appearance?.glass ? shade(appearance.glass) : undefined;
  const amber = Boolean(glass && glass.hue >= 18 && glass.hue < 45 && glass.saturation > 0.5 && glass.brightness > 0.3);
  const sweet = sweetness(lines, { volume: fields.volume?.value, abv: fields.abv?.value, amber });
  if (sweet) return propose('sweet', sweet);
  if (OTHER.test(all)) return;
  if (PINK.test(all)) return WINE.test(all) && !/blanc de noir/.test(all) ? propose('rose', 0.75) : undefined;
  // The grape of the sweet wines, but dry.
  if (/(^| )(moscat|moscatell?|muscat) (sec|seco|dry)( |$)/.test(all)) return propose('white', 0.85);

  const has = (names: string[]) => names.some((name) => ` ${all} `.includes(` ${name} `) || (name.length >= 8 && read.some((line) => appears(name, line))));
  // A colour on its own ("Blanco", "Sauvignon") counts only when nothing speaks of the other one.
  const plainWhite = /(^| )(blanc|blanco|bianco|branco|sauvignon)( |$)/.test(all) && !/(^| )(cabernet|noirs?|negre|tinto|tinta|rouge|rosso|crianza)( |$)/.test(all) && !fields.category;
  const white = has(GRAPES.white) || plainWhite, red = has(GRAPES.red);
  if (has(PLACES.sparkling)) return propose('sparkling', 0.85);
  const place = (['white', 'red'] as const).filter((kind) => has(PLACES[kind]));
  const kinds = new Set<Kind>([...(white ? ['white' as const] : []), ...(red ? ['red' as const] : []), ...place]);
  // Pale wine seen through the shoulder: yellow or olive, neither amber nor black.
  const pale = glass && glass.hue >= 36 && glass.hue <= 80 && glass.saturation > 0.45 && glass.brightness > 0.33;
  const black = glass && glass.brightness < 0.2;
  // Cava and champagne bottles are wide for their height, and their glass is as dark as that of a red.
  const wide = Math.max(0, ...(appearance?.profile ?? []).map(([, radius]) => radius)) > 0.127;
  if (kinds.size > 1) return;
  const [kind] = kinds;
  if (kind) {
    if (kind === 'red' && pale) return;
    return propose(kind, white || red ? 0.85 : 0.75);
  }

  // The glass alone says nothing: it takes a label that speaks of wine.
  const wine = WINE.test(all) || (fields.origin && !SPIRIT_PLACES.includes(fields.origin.value));
  if (!wine) return;
  if (pale) return propose('white', 0.7);
  // White wine is rarely sold in glass that hides its colour, so black glass with a slim body points to red.
  if (black && appearance?.profile && !wide) return propose('red', 0.6);
}
