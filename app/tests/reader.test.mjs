// Label reader rules, on invented labels.
import test from 'node:test';
import assert from 'node:assert/strict';
import { extractFields, extractLabel } from '../src/reader/fields.ts';
import { chooseText } from '../src/reader/text.ts';
import { findOwned } from '../src/reader/match.ts';
import { mergeFields,mergeReadings } from '../src/reader/merge.ts';
import { bands,strip } from '../src/reader/bands.ts';
import { suggestCategory } from '../src/appearance/category.ts';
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

test('volume: the table of energy never is it, and the ℮ may look like a letter',() => {
  assert.equal(values([line('100ml: E = 357 kJ/86 kcal',20,700)]).volume,undefined);
  assert.equal(values([line('100 ml',20,700),line('E = 357 kJ/86 kcal',20,730)]).volume,undefined);
  assert.equal(values([line('750ml℮',40,500),line('100ml: E = 357 kJ/86 kcal',20,700)]).volume,750);
  assert.equal(values([line('75cle',40,500)]).volume,750);
  assert.equal(values([line('37.54% vol',40,500)]).abv,undefined);
});
test('one wrong letter in a generic word is put right; a name is left alone',() => {
  assert.equal(values([line('Sclecció',30,100),line('Vinyes Velles',30,140)]).name,'Selecció Vinyes Velles');
  assert.equal(values([line('Celesta',60,100)]).name,'Celesta');
  assert.equal(values([line('EL COTXO',60,100),line('Petita',12,500)]).name,'EL COTXO');
});
test('the maker is who bottles it, without its legal form; an importer is not',() => {
  assert.equal(values([line('PRODUIT I EMBOTELLAT PER CELLER MAS FICTICI S.C.P.',20,700)]).producer,'Celler Mas Fictici');
  assert.equal(values([line('Mis en bouteille par Domaine Inventé, 11000 Lloc',20,700)]).producer,'Domaine Inventé');
  assert.equal(values([line('Imported and bottled by Nobody Brothers Ltd',20,700)]).producer,undefined);
});
test('the label behind corrects the spelling in front and tells the maker, never the name',() => {
  const front=[line('Mas Ficticl',60,100),line('Torte Antiga Can Prova',30,300)],back=[line('Torre Antiga Can Prova',20,40),line('Embotellat per Celler Mas Fictíci S.L.',14,600),line('750 ml',20,500)];
  const read=(lines) => ({ ...extractLabel(lines),lines }),{ fields }=mergeReadings(read(front),read(back));
  assert.deepEqual([fields.name.value,fields.producer.value,fields.volume.value],['Torre Antiga Can Prova','Mas Fictíci',750]);
  assert.equal(mergeReadings(read([line('Altra Cosa',60,100)]),read(back)).fields.name.value,'Altra Cosa');
  // Cut short in front, whole behind.
  const cut=mergeReadings(read([line('TORRE ANTIGA',40,100),line('Can Prova',24,400),line('Mas Fict',30,700)]),read(back)).fields;
  assert.deepEqual([cut.name.value,cut.producer.value],['Torre Antiga Can Prova','Mas Fictíci']);
  assert.deepEqual(mergeReadings(undefined,read(back)).fields.name,undefined);
});
test('sweet wine: said, or with enough signs; a dry one is not',() => {
  const kind=(...texts) => { const lines=texts.map((text,i) => line(text,20,40*i)),{ fields }=extractLabel(lines); return (fields.category??suggestCategory({ fields,lines }))?.value; };
  for(const text of ['Vi dolç natural','VINO DULCE','Vin doux naturel','Late Harvest','Moscatell dolç','Mistela','Pedro Ximénez','Sauternes']) assert.equal(kind('Mas Fictici',text),'sweet',text);
  const story='un vi fresc i càlid alhora, dolç i lleuger, ple i suau';
  assert.equal(kind(story,'500 ml','16,5% vol'),'sweet');
  assert.notEqual(kind(story,'750 ml','13% vol'),'sweet');
  assert.equal(kind('Moscat Sec','Denominació d’Origen','aromes de fruita, dolç record'),'white');
  assert.notEqual(kind('Cava Brut','amb un final dolç'),'sweet');
  assert.notEqual(kind('Licor dolç'),'sweet');
});
test('rosé wine: said, unless it is sparkling, sweet or white',() => {
  const kind=(...texts) => { const lines=texts.map((text,i) => line(text,20,40*i)),{ fields }=extractLabel(lines); return (fields.category??suggestCategory({ fields,lines }))?.value; };
  for(const texts of [['Vi rosat'],['ROSADO'],['Vin Rosé'],['Clarete','Vino de la Tierra']]) assert.equal(kind('Mas Fictici',...texts),'rose',texts[0]);
  assert.equal(kind('Cava Brut','Rosat'),'sparkling');
  assert.equal(kind('Vi dolç natural','Rosat'),'sweet');
  assert.notEqual(kind('Mas Fictici','Blanc de Noirs','Vi de la terra'),'rose');
  assert.notEqual(kind('Rose','Distilled gin'),'rose');
});
test('a line that goes round the bottle is laid flat',() => {
  // A thin dark arc on white: straight, it stays at one height.
  const width=640,height=200,data=new Uint8ClampedArray(width*height*4).fill(255),prob=new Float32Array(width*height),arc=(x) => 60+60*((x-320)/280)**2;
  for(let x=40;x<600;x++) for(let y=0;y<height;y++) { const d=Math.abs(y-arc(x)); if(d<6) prob[y*width+x]=1; if(d<2) data.set([0,0,0],(y*width+x)*4); }
  const [band,...others]=bands(prob,width,height,1),flat=strip([{ data,width,height }],band);
  assert.equal(others.length,0);
  assert.ok(band.h<40,`${band.h}`);
  const darkest=(x) => { let best=0; for(let y=1;y<48;y++) if(flat.data[(y*flat.width+x)*4]<flat.data[(best*flat.width+x)*4]) best=y; return best; };
  const at=[.1,.3,.5,.7,.9].map(f => darkest(Math.round(flat.width*f)));
  assert.ok(Math.max(...at)-Math.min(...at)<=4,at.join());
});
