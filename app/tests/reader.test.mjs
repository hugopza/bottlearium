// Label reader rules, on invented labels.
import test from 'node:test';
import assert from 'node:assert/strict';
import { extractFields, extractLabel } from '../src/reader/fields.ts';
import { chooseText } from '../src/reader/text.ts';
import { findOwned } from '../src/reader/match.ts';
import { mergeFields } from '../src/reader/merge.ts';
import { nextScan, visiblePart } from '../src/photos.ts';

const line=(text,height,y,extra) => ({ text,score: .99,x: 200,y,width: text.length*height*.5,height,...extra });
const values=(lines,known) => Object.fromEntries(Object.entries(extractFields(lines,{ now: 2026,...known })).map(([k,f]) => [k,f.value]));

test('wine label',() => {
  assert.deepEqual(values([line('LES TRES PEDRES',60,300),line('2019',24,400),line('Priorat',26,460),line('Denominació d\'Origen',18,490),line('75 cl  14% vol',18,600)]),
    { name: 'LES TRES PEDRES',vintage: '2019',origin: 'Priorat',volume: 750,abv: 14 });
});
test('founding year, age and strength are not the vintage',() => {
  const v=values([line('NORTHWIND',60,200),line('SINCE',14,300),line('1987',30,320),line('12 years',24,400),line('Single Malt Whisky',24,450),line('40% alc/vol 700 ml',18,600)]);
  assert.equal(v.vintage,undefined);
  assert.deepEqual([v.category,v.abv,v.volume,v.name],['whisky',40,700,'NORTHWIND']);
});
test('doubtful year stays empty; name is always proposed',() => {
  assert.equal(values([line('2019',24,100),line('2021',24,500)]).vintage,undefined);
  const f=extractFields([line('CASA ALTA',50,200),line('Les Feixes',40,500)]);
  assert.deepEqual([f.name.value,f.name.review],['CASA ALTA',true]);
});
test('a maker needs evidence: cellar word, known producer or repeated text',() => {
  const lines=[line('CASA ALTA',50,200),line('Les Feixes',40,500)];
  assert.equal(values(lines).producer,undefined);
  assert.equal(values(lines,{ knownProducers: ['Les Feixes'] }).producer,'Les Feixes');
  assert.equal(values([...lines,line('Les Feixes',18,40)]).producer,'Les Feixes');
});
test('maker word, wherever it is and however big',() => {
  const v=values([line('Bodega Sierra Parda',60,150),line('LUNA LLENA',40,600)]);
  assert.deepEqual([v.name,v.producer],['LUNA LLENA','Bodega Sierra Parda']);
});
test('cuvee words mark the name even when the maker is printed bigger',() => {
  const v=values([line('Anna Rovira',70,200),line('Vieilles Vignes',30,320)]);
  assert.deepEqual([v.name,v.producer],['Vieilles Vignes','Anna Rovira']);
});
test('secondary cuvée suggests the prominent maker for review and offers clean label texts',() => {
  const { fields,texts }=extractLabel([line('Marca Exemple',48,50),line('Selecció',25,140),line('Vinyes Velles',27,172),
    line('2024',24,220),line('D.O.EMPORDÀ - SPAIN',23,265),line('75 cl 14% vol',22,320),line('Lletra petita',8,380),
    line('5,5% vol',22,440),line('Contingut 1 L',22,490)]);
  assert.deepEqual([fields.name.value,fields.producer.value,fields.producer.review],['Selecció Vinyes Velles','Marca Exemple',true]);
  assert.deepEqual(texts,['Marca Exemple','Selecció Vinyes Velles','Selecció','Vinyes Velles']);
});
test('countries and appellations cannot become the producer',() => {
  for(const place of ['Portugal','Empordà','D.O.EMPORDÀ','D.O. Vall Clara','SPAIN']) {
    assert.equal(values([line(place,48,50),line('Selecció Blava',28,150)]).producer,undefined);
  }
});
test('suggestions are distinct, ranked and limited to six',() => {
  const lines=['- Mirall.','MIRALL','Balcona','Fontana','Pedrera','Estrella','Lluna','Serena'].map((text,i) => line(text,50-i,i*120));
  assert.deepEqual(extractLabel(lines).texts,['Mirall','Balcona','Fontana','Pedrera','Estrella','Lluna']);
});
test('choosing the maker as the name swaps the two, other choices affect one field',() => {
  const pick=(target,text) => chooseText(target,text,'Selecció Vinyes Velles','Marca Exemple');
  assert.deepEqual(pick('name','MARCA EXEMPLE'),{ name:'Marca Exemple',producer:'Selecció Vinyes Velles' });
  assert.deepEqual(pick('name','Selecció'),{ name:'Selecció' });
  assert.deepEqual(pick('producer','Vinyes Velles'),{ producer:'Vinyes Velles' });
});
test('text repeated on the capsule is the maker of a wine and the brand of a spirit',() => {
  const wine=values([line('Puig Alt',20,40),line('Puig Alt',55,500),line('La Solana',45,650)]);
  assert.deepEqual([wine.name,wine.producer],['La Solana','Puig Alt']);
  const gin=values([line('BOREAL',20,40),line('BOREAL',80,500),line('London Dry Gin',25,600)]);
  assert.equal(gin.name,'BOREAL');
});
test('stored spelling, odd capitals and stray punctuation',() => {
  const v=values([line('- ViNya VERda.',60,200),line('Cellr Ombriu',30,600)],{ knownProducers: ['Celler Ombriu'] });
  assert.deepEqual([v.name,v.producer],['Vinya Verda','Celler Ombriu']);
});
test('exact stored names and producers win over earlier close matches',() => {
  const v=values([line('CASA ALTA',60,200),line('CELLER PONT',30,600)],
    { knownNames: ['Casa Alba','Casa Alta'],knownProducers: ['Celler Pons','Celler Pont'] });
  assert.deepEqual([v.name,v.producer],['Casa Alta','Celler Pont']);
});
test('owned bottle: found by the label text, stranger rejected',() => {
  const bottle={ product: { name: 'Les Tres Pedres' },edition: { vintage: '2019' },variant: {} };
  const read=(...texts) => ({ lines: texts.map((text,i) => line(text,40,100*i)) });
  assert.deepEqual(findOwned(read('LES TRES PEDRES','2019'),[bottle]),[bottle]);
  assert.deepEqual(findOwned(read('MONTE CLARO','2019'),[bottle]),[]);
});

test('front names the bottle; back only completes, and a contradiction is left to check',() => {
  const field = (value) => ({ value, confidence: .9, review: false });
  const front = { name: field('Mas Fictici'), vintage: field('2019') };
  const back = { name: field('Consumiu amb moderació'), producer: field('Importador'), vintage: field('2018'), abv: field(13.5), category: field('wine') };
  assert.deepEqual(mergeFields(front, back),
    { name: field('Mas Fictici'), vintage: { ...field('2019'), review: true }, abv: field(13.5), category: field('wine') });
  assert.equal(mergeFields(front, { vintage: field('2019') }).vintage.review, false);
  assert.deepEqual(mergeFields(front), front);
  assert.deepEqual(mergeFields(undefined, { name: field('X') }), {});
});

test('scan order: front, back, whole; only the back may be skipped',() => {
  assert.equal(nextScan({}), 'front');
  assert.equal(nextScan({ front: 1 }), 'back');
  assert.equal(nextScan({ front: 1 }, true), 'whole');
  assert.equal(nextScan({ back: 1, whole: 1 }, true), 'front');
  assert.equal(nextScan({ front: 1, whole: 1 }, true), undefined);
});

test('the photo is what the screen shows',() => {
  const box = { left: 0, top: 60, width: 400, height: 600, right: 400, bottom: 660 };
  // A wide frame loses its sides on an upright screen.
  assert.deepEqual(visiblePart({ width: 1920, height: 1200 }, box, box), { x: 560, y: 0, width: 800, height: 1200 });
  assert.deepEqual(visiblePart({ width: 1920, height: 1200 }, box, { left: 0, top: 160, right: 400, bottom: 460 }), { x: 560, y: 200, width: 800, height: 600 });
});
