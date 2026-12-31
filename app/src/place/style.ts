import type { ExpressionSpecification, LayerSpecification, StyleSpecification } from 'maplibre-gl';

// Our own quiet style over the OpenMapTiles schema that OpenFreeMap serves: the colours of the app and names in Catalan.
const c = {
  land: '#f3efe4', built: '#ece6d9', green: '#dfe5d0', water: '#c4d6d5', building: '#e3dccd',
  road: '#fffdf8', edge: '#ddd5c4', main: '#f8ecd2', rail: '#cfc7b7', border: '#b9b3a3',
  ink: '#3f463c', soft: '#777b6e', sea: '#648588', venue: '#8a6f45', halo: '#f8f6f0',
};
const name: ExpressionSpecification = ['coalesce', ['get', 'name:ca'], ['get', 'name:latin'], ['get', 'name']];
const by = (...stops: number[]): ExpressionSpecification => ['interpolate', ['exponential', 1.5], ['zoom'], ...stops] as unknown as ExpressionSpecification;
const kind = (...classes: string[]): ExpressionSpecification => ['match', ['get', 'class'], classes, true, false];
const base = { source: 'map' } as const;
const round = { 'line-cap': 'round', 'line-join': 'round' } as const;
const halo = { 'text-halo-color': c.halo, 'text-halo-width': 1.4 } as const;

const road = (id: string, classes: string[], minzoom: number, width: ExpressionSpecification, edge: ExpressionSpecification, color = c.road): LayerSpecification[] => [
  { ...base, id: `${id}-edge`, type: 'line', 'source-layer': 'transportation', minzoom, filter: kind(...classes), layout: round, paint: { 'line-color': c.edge, 'line-width': edge } },
  { ...base, id, type: 'line', 'source-layer': 'transportation', minzoom, filter: kind(...classes), layout: round, paint: { 'line-color': color, 'line-width': width } },
];
const town = (id: string, classes: string[], minzoom: number, maxzoom: number, size: ExpressionSpecification, font = 'Noto Sans Regular', color = c.ink): LayerSpecification => ({
  ...base, id, type: 'symbol', 'source-layer': 'place', minzoom, maxzoom, filter: kind(...classes),
  layout: { 'text-field': name, 'text-font': [font], 'text-size': size, 'text-max-width': 8, 'symbol-sort-key': ['get', 'rank'] },
  paint: { 'text-color': color, ...halo },
});

export const style: StyleSpecification = {
  version: 8,
  sources: { map: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' } },
  glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
  layers: [
    { id: 'land', type: 'background', paint: { 'background-color': c.land } },
    { ...base, id: 'built', type: 'fill', 'source-layer': 'landuse', filter: kind('residential', 'commercial', 'industrial', 'retail'), paint: { 'fill-color': c.built, 'fill-opacity': by(8, 1, 15, .55) } },
    { ...base, id: 'wood', type: 'fill', 'source-layer': 'landcover', filter: kind('wood', 'grass'), paint: { 'fill-color': c.green, 'fill-opacity': .75, 'fill-antialias': false } },
    { ...base, id: 'park', type: 'fill', 'source-layer': 'park', paint: { 'fill-color': c.green, 'fill-opacity': .35 } },
    { ...base, id: 'water', type: 'fill', 'source-layer': 'water', paint: { 'fill-color': c.water } },
    { ...base, id: 'river', type: 'line', 'source-layer': 'waterway', minzoom: 8, layout: round, paint: { 'line-color': c.water, 'line-width': by(8, .5, 16, 4) } },
    { ...base, id: 'building', type: 'fill', 'source-layer': 'building', minzoom: 14, paint: { 'fill-color': c.building, 'fill-opacity': by(14, 0, 15.5, .9) } },
    { ...base, id: 'pier', type: 'line', 'source-layer': 'transportation', minzoom: 13, filter: kind('pier'), paint: { 'line-color': c.land, 'line-width': by(13, 1, 17, 7) } },
    { ...base, id: 'path', type: 'line', 'source-layer': 'transportation', minzoom: 14.5, filter: kind('path', 'track'), layout: round, paint: { 'line-color': c.edge, 'line-width': by(14, .6, 18, 2.4), 'line-dasharray': [2, 1.8] } },
    { ...base, id: 'rail', type: 'line', 'source-layer': 'transportation', minzoom: 10, filter: kind('rail'), paint: { 'line-color': c.rail, 'line-width': by(10, .6, 17, 2.2) } },
    ...road('street', ['minor', 'service'], 12.5, by(12.5, .6, 15, 3.2, 18, 13), by(12.5, .9, 15, 4.4, 18, 15)),
    ...road('avenue', ['tertiary', 'secondary'], 9, by(9, .5, 13, 2.6, 18, 17), by(9, .9, 13, 3.8, 18, 19)),
    ...road('highway', ['primary', 'trunk', 'motorway'], 6, by(6, .5, 10, 1.8, 13, 3.6, 18, 20), by(6, .8, 10, 2.8, 13, 5, 18, 22), c.main),
    { ...base, id: 'border', type: 'line', 'source-layer': 'boundary', filter: ['all', ['<=', ['get', 'admin_level'], 4], ['!=', ['get', 'maritime'], 1]], paint: { 'line-color': c.border, 'line-width': by(4, .7, 12, 1.4), 'line-dasharray': [3, 2] } },
    { ...base, id: 'sea-name', type: 'symbol', 'source-layer': 'water_name', filter: ['==', ['geometry-type'], 'Point'], layout: { 'text-field': name, 'text-font': ['Noto Sans Italic'], 'text-size': 12, 'text-max-width': 7 }, paint: { 'text-color': c.sea, 'text-halo-color': c.water, 'text-halo-width': 1 } },
    { ...base, id: 'street-name', type: 'symbol', 'source-layer': 'transportation_name', minzoom: 14.5, filter: kind('minor', 'service', 'tertiary', 'secondary', 'primary', 'path'), layout: { 'symbol-placement': 'line', 'text-field': name, 'text-font': ['Noto Sans Regular'], 'text-size': by(14, 10.5, 18, 13.5), 'symbol-spacing': 320 }, paint: { 'text-color': c.soft, ...halo } },
    { ...base, id: 'venue', type: 'symbol', 'source-layer': 'poi', minzoom: 16, filter: ['all', ['has', 'name'], ['<=', ['get', 'rank'], 30], ['!=', ['get', 'class'], 'bus']], layout: { 'text-field': name, 'text-font': ['Noto Sans Regular'], 'text-size': 11, 'text-max-width': 8, 'text-padding': 8, 'symbol-sort-key': ['get', 'rank'] }, paint: { 'text-color': c.venue, ...halo } },
    town('quarter', ['suburb', 'quarter', 'neighbourhood', 'hamlet'], 12.5, 17, by(12, 10.5, 16, 13), 'Noto Sans Regular', c.soft),
    town('village', ['village'], 9.5, 16, by(9, 10.5, 14, 15)),
    town('town', ['town'], 7.5, 16, by(7, 10.5, 14, 17)),
    town('city', ['city'], 4, 15, by(4, 11, 12, 19), 'Noto Sans Bold'),
    town('country', ['country'], 1, 7, by(2, 11, 6, 15), 'Noto Sans Bold', c.soft),
  ],
};
