import type { ExpressionSpecification, FilterSpecification, LayerSpecification, StyleSpecification, SymbolLayerSpecification } from 'maplibre-gl';
import liberty from './liberty.json';
import { foodShops, landmarks, venueClasses } from './around.ts';

// OpenFreeMap's "Liberty", from an untouched copy (liberty.json), so that a change over there cannot break the map here.
// Only this file changes it: names in Catalan, sizes for a phone, flat buildings, and the venues worth a memory instead of all.
const original = liberty as unknown as StyleSpecification;
const name: ExpressionSpecification = ['coalesce', ['get', 'name:ca'], ['get', 'name:latin'], ['get', 'name']];
const sizes: Record<string, ExpressionSpecification> = {
  'highway-name-minor': ['interpolate', ['linear'], ['zoom'], 15, 11.5, 18, 14.5],
  'highway-name-major': ['interpolate', ['linear'], ['zoom'], 13, 11.5, 18, 15.5],
  label_other: ['interpolate', ['linear'], ['zoom'], 8, 9, 12, 10.5, 16, 12.5],
  label_village: ['interpolate', ['linear'], ['zoom'], 7, 11, 11, 13.5, 15, 17],
  label_town: ['interpolate', ['linear'], ['zoom'], 7, 12.5, 11, 15.5, 15, 19],
};
const left = /^(poi_|building-3d$|road_one_way)/;

export const venueFilter = ['all', ['has', 'name'], ['any',
  ['match', ['get', 'class'], [...venueClasses.table, ...venueClasses.shop], true, false],
  ['all', ['==', ['get', 'class'], 'shop'], ['match', ['get', 'subclass'], foodShops, true, false]]]] as unknown as ExpressionSpecification;
export const landmarkFilter = ['all', ['has', 'name'], ['match', ['get', 'class'], landmarks, true, false], ['!=', ['get', 'subclass'], 'tram_stop']] as unknown as ExpressionSpecification;

/** How far each one is seen from: the best known of every corner first, and all of them from close up. */
const venue = (id: string, filter: ExpressionSpecification, ranks: number[], size: number, layout: SymbolLayerSpecification['layout'], color: string): SymbolLayerSpecification => ({
  id, type: 'symbol', source: 'openmaptiles', 'source-layer': 'poi', minzoom: 14,
  filter: ['all', filter, ['<=', ['get', 'rank'], ['step', ['zoom'], ...ranks]]] as unknown as FilterSpecification,
  layout: {
    'icon-image': ['get', 'class'], 'icon-size': ['interpolate', ['linear'], ['zoom'], 14, size * .8, 18, size * 1.15], 'icon-padding': 4,
    'text-field': name, 'text-max-width': 8, 'text-anchor': 'top', 'text-offset': [0, .8], 'text-optional': true, 'symbol-sort-key': ['get', 'rank'], ...layout,
  },
  paint: { 'text-color': color, 'text-halo-color': '#fff', 'text-halo-width': 1.4 },
});
export const venueLayers = ['landmark', 'venue'];

const kept = original.layers.filter(({ id }) => !left.test(id)).map((layer): LayerSpecification => {
  if (layer.id === 'building') { const { maxzoom, ...flat } = layer; return flat as LayerSpecification; }
  if (layer.type !== 'symbol' || !JSON.stringify(layer.layout?.['text-field'] ?? '').includes('name_en')) return layer;
  return { ...layer, layout: { ...layer.layout, 'text-field': name, ...(sizes[layer.id] && { 'text-size': sizes[layer.id] }) } };
});
const towns = kept.findIndex(({ id }) => id === 'airport');

export const style: StyleSpecification = {
  ...original,
  sources: {
    ...original.sources,
    // The same tiles from further away: the towns around and their limits, which a close view does not bring.
    around: { type: 'vector', url: 'https://tiles.openfreemap.org/planet', maxzoom: 11 },
  },
  layers: [
    ...kept.slice(0, towns),
    venue('landmark', landmarkFilter, [1, 15, 4, 16, 10, 17, 1000], .9, { 'text-font': ['Noto Sans Italic'], 'text-size': 11.5 }, '#5b5f66'),
    venue('venue', venueFilter, [3, 15, 20, 16, 1000], 1.1, { 'text-font': ['Noto Sans Regular'], 'text-size': ['interpolate', ['linear'], ['zoom'], 15, 12, 18, 14] }, '#33373d'),
    ...kept.slice(towns),
    // Not to be seen: a source is only loaded if a layer needs it.
    { id: 'around', type: 'line', source: 'around', 'source-layer': 'boundary', minzoom: 12, paint: { 'line-opacity': 0 } },
  ],
};
