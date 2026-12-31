import type { Audience, BottleView, Category, GeometryFamily, Place, Precision } from '../model.ts';

// Everything here is fictional: people, labels, places and conversations. The screens mark it as an example.

type Shape = GeometryFamily['shape'];
type Label = [name: string, category: Category, origin: string, vintage?: string, producer?: string, shape?: Shape];

export type ExamplePost = {
  id: string;
  /** Position in the author's bottles. */
  bottle: number;
  title: string;
  comment: string;
  place: Place;
  precision: Precision;
  audience: Audience;
  date: string;
  publishedAt: string;
  rating?: number;
  photos: string[];
  likes: string[];
  comments: { by: string; text: string; at: string }[];
};

export type ExamplePerson = {
  id: string;
  handle: string;
  name: string;
  bio: string;
  isPrivate?: boolean;
  follows: string[];
  /** How this person relates to the user from the start. */
  toUser?: 'follower' | 'request';
  /** Since when. */
  toUserAt?: string;
  bottles: BottleView[];
  /** Bottle ids, in the order of the shelf. */
  favorites: string[];
  posts: ExamplePost[];
};

const usualShape: Partial<Record<Category, Shape>> = { red: 'bordeaux', white: 'burgundy', sparkling: 'sparkling', whisky: 'square', tequila: 'square' };

function cellar(person: string, labels: Label[]): BottleView[] {
  return labels.map(([name, category, origin, vintage, producer, shape = usualShape[category] ?? 'round'], index) => {
    const id = `${person}-${index + 1}`;
    const day = String(28 - index).padStart(2, '0');
    return {
      geometry: { id: `family-${shape}`, shape },
      product: { id: `${id}-product`, name, category, origin, producer },
      edition: { id: `${id}-edition`, productId: `${id}-product`, vintage },
      variant: { id: `${id}-variant`, editionId: `${id}-edition`, geometryId: `family-${shape}`, volume: ['red', 'white', 'sparkling'].includes(category) ? 750 : 700 },
      bottle: { id, variantId: `${id}-variant`, addedAt: `2026-11-${day}T12:00:00Z` },
    };
  });
}

const ids = (person: string, positions: number[]) => positions.map((position) => `${person}-${position}`);
const photo = (name: string) => `/examples/${name}.webp`;

/** What followers leave on the example memories, by memory, once the user shares them: who and how many minutes later. Never on the user's own. */
export const exampleReactions: Record<string, { likes: { by: string; after: number }[]; comments: { by: string; text: string; after: number }[] }> = {
  'example-memory-1': {
    likes: [{ by: 'example-laia', after: 1 }, { by: 'example-marc', after: 3 }],
    comments: [{ by: 'example-marc', text: 'Aquesta llum només la fa el Priorat.', after: 2 }],
  },
  'example-memory-2': {
    likes: [{ by: 'example-laia', after: 1 }],
    comments: [{ by: 'example-laia', text: 'Guarda’m lloc a l’ombra.', after: 2 }],
  },
};

export const examplePeople: ExamplePerson[] = [
  {
    id: 'example-laia', handle: 'laia.costa', name: 'Laia Costa', bio: 'Vins de costa i sobretaules llargues.',
    follows: ['example-marc', 'example-claudia', 'example-nora'], toUser: 'follower', toUserAt: '2026-12-29T18:10:00Z',
    bottles: cellar('laia', [
      ['Finestra de Sal', 'white', 'Empordà', '2023', 'Vinyes de la Rasa'],
      ['Llinda de Boira', 'red', 'Priorat', '2021', 'Celler del Llindar'],
      ['Brasa de Sílex', 'whisky', 'Escòcia', undefined, 'Obrador de Sílex'],
      ['Mas de les Ombres', 'red', 'Montsant', '2019', undefined, 'burgundy'],
      ['Clar de Guix', 'sparkling', 'Penedès', undefined, 'Celler de la Clota'],
      ['Vela Baixa', 'white', 'Empordà', '2024', 'Vinyes de la Rasa'],
      ['Garbí Lent', 'white', 'Alella', '2022'],
      ['Ginebrer Blau', 'gin', 'Menorca', undefined, 'Alambí del Port'],
      ['Pedra d’Escull', 'red', 'Empordà', '2020', 'Vinyes de la Rasa'],
    ]),
    favorites: ids('laia', [2, 4, 1, 3, 8, 5]),
    posts: [
      {
        id: 'example-post-terrace', bottle: 0, title: 'Primer dinar de sol', comment: 'Vam arribar tard i ens van guardar la taula del racó.',
        place: { region: 'Empordà', exact: 'Terrassa del far' }, precision: 'region', audience: 'public',
        date: '2026-12-28', publishedAt: '2026-12-28T16:20:00Z', rating: 4.5, photos: [photo('terrace'), photo('deck'), photo('pergola')],
        likes: ['example-marc', 'example-claudia', 'example-pau'],
        comments: [
          { by: 'example-marc', text: 'Aquesta taula és la bona. Encara fan l’arròs?', at: '2026-12-28T17:02:00Z' },
          { by: 'example-claudia', text: 'Quina llum, al desembre!', at: '2026-12-28T19:40:00Z' },
        ],
      },
      {
        id: 'example-post-patio', bottle: 5, title: '', comment: 'Provada a cegues. Ningú no va encertar l’anyada.',
        place: { region: 'Empordà', exact: '' }, precision: 'none', audience: 'followers',
        date: '2026-12-06', publishedAt: '2026-12-07T10:05:00Z', rating: 4, photos: [photo('patio')],
        likes: ['example-claudia'], comments: [],
      },
      {
        id: 'example-post-river', bottle: 8, title: 'A la vora del riu', comment: 'Pa, formatge i cap pressa.',
        place: { region: 'Terres de l’Ebre', exact: '' }, precision: 'region', audience: 'public',
        date: '2026-12-13', publishedAt: '2026-12-13T18:30:00Z', photos: [photo('river')],
        likes: ['example-marc', 'example-nora'], comments: [],
      },
      {
        id: 'example-post-street', bottle: 4, title: 'Bombolles a mitja tarda', comment: '',
        place: { region: 'Ligúria', exact: '' }, precision: 'region', audience: 'public',
        date: '2026-10-17', publishedAt: '2026-10-18T09:15:00Z', rating: 5, photos: [photo('street')],
        likes: ['example-claudia', 'example-nora'], comments: [],
      },
    ],
  },
  {
    id: 'example-marc', handle: 'marc.vidal', name: 'Marc Vidal', bio: 'Negres de llicorella i alguna escapada.',
    follows: ['example-laia', 'example-pau'], toUser: 'follower', toUserAt: '2026-12-27T11:45:00Z',
    bottles: cellar('marc', [
      ['Llinda de Boira', 'red', 'Priorat', '2021', 'Celler del Llindar'],
      ['Tossal del Silenci', 'red', 'Priorat', '2018', 'Celler del Llindar'],
      ['Camí de Pissarra', 'red', 'Priorat', '2017'],
      ['Serra Adormida', 'red', 'Montsant', '2013', undefined, 'burgundy'],
      ['Torb d’Hivern', 'whisky', 'Pirineu', undefined, 'Obrador de Sílex'],
      ['Mas de les Ombres', 'red', 'Montsant', '2019', undefined, 'burgundy'],
      ['Fum de Canya', 'rum', 'Martinica'],
      ['Pou de Lluna', 'white', 'Terra Alta', '2022'],
      ['Set Marges', 'red', 'Priorat', '2016'],
      ['Mar de Fons', 'white', 'Alella', '2023'],
      ['Nit de Terral', 'red', 'Terra Alta', '2020'],
    ]),
    favorites: ids('marc', [1, 4, 5, 2, 9]),
    posts: [
      {
        id: 'example-post-harbour', bottle: 0, title: 'L’última nit', comment: 'La vam obrir a l’escala, amb gots de cuina.',
        place: { region: 'Ligúria', exact: 'Escala del port' }, precision: 'exact', audience: 'public',
        date: '2026-12-26', publishedAt: '2026-12-27T09:12:00Z', rating: 5, photos: [photo('harbour')],
        likes: ['example-laia', 'example-claudia', 'example-pau', 'example-nora'],
        comments: [{ by: 'example-laia', text: 'Amb gots de cuina sempre és millor.', at: '2026-12-27T10:31:00Z' }],
      },
      {
        id: 'example-post-winter', bottle: 4, title: 'Reservada per al primer fred', comment: 'Fumada però dolça. L’acabarem a poc a poc, quan torni la neu.',
        place: { region: '', exact: '' }, precision: 'none', audience: 'public',
        date: '2026-12-19', publishedAt: '2026-12-19T21:44:00Z', rating: 4, photos: [],
        likes: ['example-pau'], comments: [{ by: 'example-pau', text: 'Compta amb mi per a la neu.', at: '2026-12-20T08:20:00Z' }],
      },
      {
        id: 'example-post-shelf', bottle: 3, title: 'Prestatge nou', comment: '',
        place: { region: 'Priorat', exact: '' }, precision: 'region', audience: 'public',
        date: '2026-11-15', publishedAt: '2026-11-15T12:00:00Z', photos: ['/example-2.webp'],
        likes: ['example-laia'], comments: [],
      },
    ],
  },
  {
    id: 'example-claudia', handle: 'claudia.soler', name: 'Clàudia Soler', bio: 'Destil·lats, cuina i ciutats petites.',
    follows: ['example-laia', 'example-marc', 'example-pau'],
    bottles: cellar('claudia', [
      ['Brasa de Sílex', 'whisky', 'Escòcia', undefined, 'Obrador de Sílex'],
      ['Ginebrer Blau', 'gin', 'Menorca', undefined, 'Alambí del Port'],
      ['Fum de Canya', 'rum', 'Martinica'],
      ['Clar de Guix', 'sparkling', 'Penedès', undefined, 'Celler de la Clota'],
      ['Sol d’Atzavara', 'tequila', 'Jalisco'],
      ['Roure i Mel', 'brandy', 'Penedès'],
      ['Neu Fosa', 'vodka', 'Pirineu', undefined, 'Obrador de Sílex'],
    ]),
    favorites: ids('claudia', [1, 2, 4, 6, 3]),
    posts: [
      {
        id: 'example-post-dinner', bottle: 0, title: 'Un sopar de dimarts que es va allargar fins que van apagar els llums',
        comment: 'Quatre a taula, una ampolla per compartir i les històries de sempre. En Pau va dur el pa i es va quedar a fregar els plats.',
        place: { region: 'Osona', exact: '' }, precision: 'region', audience: 'public',
        date: '2026-12-22', publishedAt: '2026-12-23T08:50:00Z', rating: 4.5, photos: [photo('dinner')],
        likes: ['example-laia', 'example-pau'],
        comments: [{ by: 'example-pau', text: 'Els plats, tots.', at: '2026-12-23T09:30:00Z' }],
      },
      {
        id: 'example-post-garden', bottle: 3, title: 'Brindis al jardí', comment: 'Va parar de ploure just a temps.',
        place: { region: 'Penedès', exact: '' }, precision: 'region', audience: 'followers',
        date: '2026-11-08', publishedAt: '2026-11-08T20:10:00Z', photos: [photo('garden')],
        likes: ['example-laia', 'example-marc'], comments: [],
      },
    ],
  },
  {
    id: 'example-pau', handle: 'pau.riera', name: 'Pau Riera', bio: 'Aprenent a tastar sense presses.',
    follows: ['example-claudia', 'example-laia'],
    bottles: cellar('pau', [
      ['Serra Adormida', 'red', 'Montsant', '2013', undefined, 'burgundy'],
      ['Pou de Lluna', 'white', 'Terra Alta', '2022'],
      ['Nit de Terral', 'red', 'Terra Alta', '2020'],
      ['Clar de Guix', 'sparkling', 'Penedès', undefined, 'Celler de la Clota'],
      ['Torb d’Hivern', 'whisky', 'Pirineu', undefined, 'Obrador de Sílex'],
    ]),
    favorites: ids('pau', [3, 1, 2]),
    posts: [
      {
        id: 'example-post-pergola', bottle: 1, title: 'Taula per a sis', comment: 'La primera que porto jo. Va agradar.',
        place: { region: 'Terra Alta', exact: '' }, precision: 'region', audience: 'public',
        date: '2026-12-20', publishedAt: '2026-12-20T17:25:00Z', rating: 4, photos: [photo('pergola')],
        likes: ['example-claudia', 'example-laia'],
        comments: [{ by: 'example-claudia', text: 'Va agradar molt!', at: '2026-12-20T18:00:00Z' }],
      },
    ],
  },
  {
    id: 'example-nora', handle: 'nora.pla', name: 'Nora Pla', bio: 'Llibreta de tast, per als de casa.', isPrivate: true,
    follows: ['example-laia'], toUser: 'request', toUserAt: '2026-12-30T20:05:00Z',
    bottles: cellar('nora', [
      ['Garbí Lent', 'white', 'Alella', '2022'],
      ['Set Marges', 'red', 'Priorat', '2016'],
      ['Sol d’Atzavara', 'tequila', 'Jalisco'],
      ['Mar de Fons', 'white', 'Alella', '2023'],
    ]),
    favorites: ids('nora', [2, 1]),
    posts: [
      {
        id: 'example-post-nora', bottle: 1, title: 'Aniversari a casa', comment: 'Guardada deu anys.',
        place: { region: 'Maresme', exact: '' }, precision: 'region', audience: 'followers',
        date: '2026-12-12', publishedAt: '2026-12-12T22:00:00Z', photos: [photo('dinner')], likes: ['example-laia'], comments: [],
      },
    ],
  },
];
