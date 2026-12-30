import type { BottleView, Category, GeometryFamily, Memory } from './model.ts';

const families: GeometryFamily[] = [
  { id: 'family-bordeaux', shape: 'bordeaux' },
  { id: 'family-burgundy', shape: 'burgundy' },
  { id: 'family-square', shape: 'square' },
  { id: 'family-sparkling', shape: 'sparkling' },
];

const labels: { name: string; producer: string; vintage?: string; edition?: string; category: Category; origin: string }[] = [
  { name: 'Llinda de Boira', producer: 'Celler del Llindar', vintage: '2021', category: 'red', origin: 'Priorat' },
  { name: 'Finestra de Sal', producer: 'Vinyes de la Rasa', vintage: '2023', category: 'white', origin: 'Empordà' },
  { name: 'Brasa de Sílex', producer: 'Obrador de Sílex', edition: 'Single Malt', category: 'whisky', origin: 'Escòcia' },
  { name: 'Clar de Guix', producer: 'Celler de la Clota', edition: 'Brut', category: 'sparkling', origin: 'Penedès' },
];

export const exampleBottles: BottleView[] = labels.map(({ name, producer, vintage, edition, category, origin }, index) => {
  const key = `example-${index + 1}`;
  const geometry = families[index];
  return {
    geometry,
    product: { id: `${key}-product`, name, producer, category, origin },
    edition: { id: `${key}-edition`, productId: `${key}-product`, vintage, name: edition },
    variant: { id: `${key}-variant`, editionId: `${key}-edition`, geometryId: geometry.id, volume: category === 'whisky' ? 700 : 750 },
    bottle: { id: key, variantId: `${key}-variant`, addedAt: '2025-05-14T12:00:00Z' },
  };
});

export function isExampleBottle(id: string) {
  return exampleBottles.some(({ bottle }) => bottle.id === id);
}

export const exampleMemories: Memory[] = [
  {
    id: 'example-memory-1', bottleId: 'example-1', title: 'Un vespre entre vinyes',
    comment: 'La llum de tarda tenyia de coure les terrasses de pedra seca.',
    date: '2025-05-18', place: { region: 'Priorat', exact: '' }, photos: [],
  },
  {
    id: 'example-memory-2', bottleId: 'example-2', title: 'Vora el mar',
    comment: 'Una taula a l’ombra i el paisatge de la costa al fons.',
    date: '2025-05-12', place: { region: 'Empordà', exact: '' }, photos: [],
  },
];
