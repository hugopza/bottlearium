// Label lines -> form fields. Generic rules only.
// Name: always the best proposal, for the user to correct. Producer, year, volume, strength and origin: empty beats invented.
import type { Category } from '../model.ts';
import { distance,plain } from './text.ts';
import type { Field,Fields,Line } from './types.ts';

type Plain=Line&{ p: string; };
type Found<T>={ value: T; confidence: number; };
type Block={ text: string; p: string; score: number; height: number; weight: number; twice: boolean; };

const ORIGINS=['Empordà','Priorat','Penedès','Montsant','Terra Alta','Costers del Segre','Conca de Barberà','Pla de Bages','Alella','Tarragona','Catalunya',
  'Rioja','Ribera del Duero','Rueda','Rías Baixas','Ribeira Sacra','Ribeiro','Valdeorras','Bierzo','Toro','Jumilla','Somontano','Navarra','Cariñena','Calatayud','La Mancha','Valdepeñas','Utiel-Requena','Jerez','Montilla-Moriles',
  'Bordeaux','Médoc','Saint-Émilion','Pomerol','Bourgogne','Chablis','Beaujolais','Côtes du Rhône','Châteauneuf-du-Pape','Côtes de Provence','Sancerre','Alsace','Champagne','Languedoc',
  'Chianti','Barolo','Barbaresco','Montalcino','Valpolicella','Toscana','Puglia','Sicilia','Piemonte','Veneto','Douro','Dão','Alentejo','Vinho Verde','Mosel','Rheingau','Tokaj','Mendoza','Maipo','Barossa','Marlborough','Napa Valley',
  'Speyside','Islay','Highlands','Kentucky','Cognac','Armagnac','Jamaica','Antilles'];
// Order matters: a spirit word wins over a colour word ("rhum blanc" is rum).
const CATEGORIES: [Category,string][]=[['whisky','whisky|whiskey|bourbon|single malt|scotch'],['rum','rum|rhum|ron'],['gin','gin'],['vodka','vodka'],['tequila','tequila|mezcal'],
['brandy','brandy|cognac|armagnac|brandi'],['beer','beer|cervesa|cerveza|biere|birra|lager|ipa'],['sparkling','cava|champagne|prosecco|brut|cremant|espumoso|escumos|spumante'],
['red','vi negre|vino tinto|tinto|vin rouge|rouge|red wine|vino rosso'],['white','vi blanc|vino blanco|vin blanc|white wine|vino bianco']];
const FOUNDED=/\b(since|depuis|desde|des de|est|estd|established|founded|fundad[ao]|fundat|anno|dal|seit|maison fondee)\b/;
const GRAPES='garnatxa|garnacha|grenache|tempranillo|ull de llebre|carinyena|samso|cabernet|sauvignon|merlot|syrah|shiraz|chardonnay|macabeu|xarel lo|parellada|albarino|verdejo|riesling|pinot|noir|gris|primitivo|monastrell|malbec|moscatell?';
// Words that describe a bottle but never name it on their own.
const GENERIC=new RegExp(`^(?:(?:${GRAPES}|vi|vino|vin|wine|dolc|dulce|sec|seco|negre|tinto|rouge|red|blanc|blanco|white|rosat|rosado|rose|brut|nature|reserva|crianza|criança|gran|denominacio|denominacion|denomination|origen|origine|controlee|appellation|indicazione|geografica|protetta|do|doc|docg|aoc|igp|igt|spain|espana|france|italia|italy|product|produce|produit|produced|bottled|embotellat|embotellado|imported|importe|original|premium|quality|genuine|traditionnel|traditional|triple|distilled|pure|grain|de|del|dels|d|l|la|el|les|du|des|of|the|and|by|i|y|et|vodka|rum|rhum|ron|gin|whisky|whiskey|sans|alcool|alcohol|vol|alc|ml|cl|boisson|drink|spirit|spiced|gold|silver|dark|black|single|malt|aged|blended|island)(?: |$))+$`);
const PRODUCER=/\b(celler|cellers|bodega|bodegas|chateau|domaine|cantina|cantine|tenuta|weingut|winery|vineyards|distillery|distilleria|destilerias?|vins|vinyes i cellers)\b/;
const COMMON='dolc dulce negre tinto blanc blanco white rouge rosat rosado reserva crianza denominacio denomination origen origine controlee appellation original premium quality vodka whisky bordeaux sans alcool triple distilled gold spiced flavour boisson gourmande geografica protetta traditionnel imported'.split(' ');
// Words that mark a cuvée: when two blocks compete, the one with them is the wine's name, the other its maker.
const CUVEE=/\b(seleccio|seleccion|selection|selezione|vinyes velles|vinas viejas|vieilles vignes|old vines|cuvee|reserva|reserve|riserva|finca|vinya|vina|collection)\b/;
// A line naming a country is where it is made, not who makes it.
const COUNTRY=/\b(sweden|finland|russia|france|franca|francia|italia|italy|spain|espana|espanya|germany|poland|scotland|ireland|portugal|mexico|argentina|chile|australia|new zealand|south africa|usa|united states|canada|japan)\b/;
const APPELLATION=/\b(?:d\s*\.\s*o\.|a\.o\.|i\.g\.|(?:do|docg?|dop|aoc|aop|igp|igt|denominacion?|denomination|appellation)\b)/;
const PHRASES=['vidolc','vinegre','vinblanc','vinrosat','vinotinto','vinoblanco','vinrouge'];
const CONNECTORS=/^(de|del|dels|d|la|el|les|du|des|di|of|y|i|&)$/;
const SPIRITS=['whisky','rum','gin','vodka','tequila','brandy'];
const VOLUMES=[50,100,187,200,250,330,350,375,440,500,620,700,750,1000,1500,1750,3000];

const field=<T>(value: T,confidence: number,review=confidence<.95): Field<T> => ({ value,confidence: Math.round(confidence*100)/100,review });
// Several different values for one field means doubt.
const only=<T>(found: Found<T>[]) => found.length&&new Set(found.map(f => f.value)).size===1? field(found[0].value,Math.max(...found.map(f => f.confidence))):undefined;

// Stray punctuation off the ends; odd capitals ("CELler") to title case. Accents stay as read.
function tidy(text: string) {
  const clean=text.replace(/\s+/g,' ').replace(/^[^\p{L}\p{N}(]+|[^\p{L}\p{N})]+$/gu,'');
  if(!clean.split(' ').some(w => /\p{Ll}\p{Lu}|\p{Lu}{2}\p{Ll}/u.test(w))) return clean;
  return clean.split(' ').map((w,i) => i&&CONNECTORS.test(plain(w))? w.toLocaleLowerCase():w.toLocaleLowerCase().replace(/\p{L}/u,c => c.toLocaleUpperCase())).join(' ');
}
const compact=(s: string) => plain(s).replace(/[^a-z0-9]/g,'');
// The spelling the user already has, when the reading is very close to it.
function stored(value: string,known: string[]) {
  const v=compact(value);
  return known.find(k => compact(k)===v)??known.find(k => {
    const c=compact(k),slack=Math.min(2,Math.floor(c.length/5));
    return Math.abs(c.length-v.length)<=slack&&distance(c,v)<=slack&&c.replace(/\D/g,'')===v.replace(/\D/g,'');
  });
}

type Options={ now?: number; knownProducers?: string[]; knownNames?: string[]; };
export function extractFields(lines: Line[],options?: Options): Fields {
  return extractLabel(lines,options).fields;
}

export function extractLabel(lines: Line[],{ now=new Date().getFullYear(),knownProducers=[],knownNames=[] }: Options={}) {
  const all=lines.map(l => ({ ...l,p: plain(l.text) })).filter(l => l.score>=.6&&l.p);
  const near=(a: Line,b: Line) => Math.abs(a.y-b.y)<2.2*Math.max(a.height,b.height)&&Math.abs(a.x-b.x)<Math.max(a.width,b.width);

  const years: Found<string>[]=[],volumes: Found<number>[]=[],abvs: Found<number>[]=[];
  for(const l of all) {
    const year=l.p.match(/(?:^| )((?:19[5-9]|20\d)\d)(?= |$)/);
    if(year&&+year[1]<=now&&l.score>=.9&&!/©|\b(lot|ans|anys|years|anos)\b/.test(l.p)&&!all.some(o => (o===l||near(l,o))&&FOUNDED.test(o.p))) years.push({ value: year[1],confidence: l.score });
    for(const m of l.p.matchAll(/(?:^|[^\d.,])(\d{1,4}(?:[.,]\d{1,2})?) ?(ml|cl|l)(?![a-z])/g)) {
      const ml=Math.round(parseFloat(m[1].replace(',','.'))*{ ml: 1,cl: 10,l: 1000 }[m[2] as 'ml'|'cl'|'l']);
      if(VOLUMES.includes(ml)&&l.score>=.8) volumes.push({ value: ml,confidence: l.score });
    }
    const abv=l.p.match(/(\d{1,2}(?:[.,]\d)?) ?%/);
    if(abv&&/\b(vol|alc)|% ?(vol|alc)|alc\.|vol\b/.test(l.p)&&l.score>=.85) {
      const v=parseFloat(abv[1].replace(',','.'));
      if(v>=4&&v<=70) abvs.push({ value: v,confidence: l.score });
    }
  }

  const origins: (Found<string>&{ size: number; })[]=[];
  for(const name of ORIGINS) {
    const o=plain(name);
    for(const l of all) if(l.score>=.8&&(` ${l.p} `.includes(` ${o} `)||(o.length>=7&&distance(o,l.p)<=1))) origins.push({ value: name,size: l.height,confidence: l.score });
  }
  origins.sort((a,b) => b.size-a.size);
  // A region inside a broader one ("Catalunya") gives way to the specific one.
  const specific=origins.filter(o => o.value!=='Catalunya');
  const origin=only(specific.length? specific:origins);

  let category: Field<Category>|undefined;
  for(const [value,pattern] of CATEGORIES) {
    const hit=all.filter(l => l.score>=.8&&new RegExp(`(^| )(${pattern})( |$)`).test(l.p));
    if(hit.length) { category=field(value,Math.max(...hit.map(l => l.score))); break; }
  }

  // Name and producer: the most prominent blocks of text that are not just a description.
  const originWords=ORIGINS.map(plain);
  // Tolerant on purpose: a misread "dolç" or "Bordeaux" must still count as description, not as a name.
  const describes=(p: string) => {
    const rest=originWords.reduce((t,o) => ` ${t} `.replace(` ${o} `,' ').trim(),p.replace(/[.,]/g,' ').replace(/ +/g,' ').trim());
    const joined=rest.replace(/ /g,'');
    return !rest||GENERIC.test(rest)||rest.split(' ').every(w => GENERIC.test(w)||(w.length>=4&&COMMON.some(g => distance(w,g)<=(w.length>=7? 2:1)&&Math.abs(g.length-w.length)<=2)))
      ||PHRASES.some(g => Math.abs(g.length-joined.length)<=1&&distance(g,joined)<=2)||originWords.some(o => o.length>=7&&Math.abs(o.length-rest.length)<=2&&distance(o,rest)<=2);
  };
  const readable=lines.map(l => ({ ...l,p: plain(l.text) })).filter(l => l.score>=.55&&l.p.replace(/[^a-z]/g,'').length>=3&&!/\d{2}|%|\d *(?:ml|cl|l)\b/.test(l.p)&&!FOUNDED.test(l.p));
  const stacked=(a: Line,b: Line) => Math.abs(a.y-b.y)<1.6*Math.max(a.height,b.height)&&Math.abs(a.x-b.x)<Math.max(a.width,b.width)/2;
  const alike=(a: Plain,b: Plain) => Math.abs(a.p.length-b.p.length)<=3&&distance(a.p,b.p)<=2;
  const elsewhere=(a: Plain) => readable.filter(b => b!==a&&Math.abs(b.y-a.y)>2*a.height&&(alike(a,b)||(a.p.length>=4&&b.p.length>a.p.length&&b.p.length<=a.p.length+3&&b.p.includes(a.p))));
  // A sentence is small print or a slogan, rarely a name.
  const weight=(l: Plain) => l.height*l.score*(l.p.split(' ').length>=4? .5:1)*(elsewhere(l).length? 1.25:1);

  const place=(p: string) => COUNTRY.test(p)||APPELLATION.test(p)||originWords.includes(p);
  let candidates=readable.filter(l => !describes(l.p)&&!place(l.p)).sort((a,b) => weight(b)-weight(a));
  // Nothing but descriptions: the appellation itself is the best name there is.
  if(!candidates.length) candidates=readable.filter(l => originWords.some(o => l.p.includes(o))).sort((a,b) => weight(b)-weight(a));

  const blocks: Block[]=[],used=new Set<Plain>();
  // Keep distinct lines even when fuzzy matching treats them as repeated readings.
  const options=candidates.map(l => ({ texts: [tidy(l.text)],weight: l.height*l.score,height: l.height,score: l.score }));
  for(const seed of candidates) {
    if(used.has(seed)||candidates.some(o => used.has(o)&&alike(o,seed))) continue;
    const block=[seed];
    for(let grew=true;grew;) {
      grew=false;
      for(const l of candidates) if(!used.has(l)&&!block.includes(l)&&block.length<3&&l.p.split(' ').length<4&&seed.p.split(' ').length<4&&l.score>seed.score-.15&&l.height>seed.height*.65&&l.height<seed.height*1.5&&block.some(b => stacked(b,l)&&!alike(b,l))) { block.push(l); grew=true; }
    }
    block.forEach(l => used.add(l));
    // Little words between the lines ("del", "d'") belong to the name too.
    const ys=block.map(l => l.y);
    const joints=lines.map(l => ({ ...l,p: plain(l.text) })).filter(l => l.score>=.8&&CONNECTORS.test(l.p)&&l.y>Math.min(...ys)&&l.y<Math.max(...ys)&&Math.abs(l.x-seed.x)<seed.width/2);
    // Of several readings of the same words, keep the surest.
    const best=(l: Plain) => [l,...elsewhere(l)].sort((a,b) => Math.round((b.score-a.score)*20)||b.p.length-a.p.length)[0];
    const ordered=[...block,...joints].sort((a,b) => Math.abs(a.y-b.y)<a.height/2? a.x-b.x:a.y-b.y);
    const text=ordered.map(l => tidy(joints.includes(l)? l.text:best(l).text)).join(' ');
    const joinedText=block.length>1? tidy(text):text;
    if(block.length>1) {
      const parts=ordered.filter(l => !joints.includes(l)).map(l => tidy(l.text));
      options.unshift({ texts: [joinedText,...parts],weight: Math.max(...block.map(l => l.height*l.score)),
        height: Math.min(...block.map(l => l.height)),score: Math.min(...block.map(l => l.score)) });
    }
    blocks.push({ text: joinedText,p: plain(joinedText),score: Math.min(...block.map(l => l.score)),height: Math.max(...block.map(l => l.height)),weight: Math.max(...block.map(weight)),twice: block.some(l => elsewhere(l).length) });
  }
  blocks.sort((a,b) => b.weight-a.weight);

  const spirit=category&&SPIRITS.includes(category.value);
  const plausible=(b: Block,top: Block) => b.score>=.75&&!place(b.p)&&b.height>=top.height*.3&&b.p.length>=4&&b.p.split(' ').length<=5;
  // Explicit maker evidence takes precedence over repetition and cuvée clues.
  const sure=(b: Block) => PRODUCER.test(b.p)||stored(b.text,knownProducers);
  let producerBlock=blocks.find(b => !place(b.p)&&sure(b));
  let inferred=false;
  let nameBlock=blocks.find(b => b!==producerBlock);
  if(!producerBlock&&nameBlock) {
    const top=nameBlock;
    const others=blocks.filter(b => b!==top&&plausible(b,top));
    let second=others.find(b => b.twice)??others[0];
    if(second) {
      // Which is which: a cuvée word marks the name; for a wine, the repeated text marks the maker.
      const cuvee=CUVEE.test(second.p)&&!CUVEE.test(top.p);
      const swap=!stored(top.text,knownNames)&&(cuvee||(!spirit&&top.twice&&!second.twice&&second.height>=top.height*.5));
      inferred=swap&&cuvee&&!place(top.p);
      if(swap) [nameBlock,second]=[second,top];
      if((second.twice||inferred)&&!place(second.p)) producerBlock=second;
    }
  }
  // A lone block is the name, even if it looked like a maker.
  if(!nameBlock&&producerBlock&&!PRODUCER.test(producerBlock.p)) [nameBlock,producerBlock]=[producerBlock,undefined];

  const proposal=(block: Block|undefined,known: string[]) => {
    if(!block) return;
    const match=stored(block.text,known),sure=match||(block.twice&&block.score>=.95);
    return field(match||block.text,block.score*(sure? 1:.7),!sure);
  };
  const name=proposal(nameBlock,knownNames),producer=proposal(producerBlock,knownProducers);

  if(inferred&&producer) producer.review=true;
  const fields={ name,producer,vintage: only(years),origin,volume: only(volumes),abv: only(abvs),category };
  const texts: string[]=[];
  const minHeight=Math.max(0,...readable.map(l => l.height))*.3;
  for(const option of options.sort((a,b) => b.weight-a.weight)) {
    if(option.height<minHeight||option.score<.75) continue;
    for(const text of option.texts) {
      if(texts.length<6&&text.length<=100&&!place(plain(text))&&!texts.some(t => compact(t)===compact(text))) texts.push(text);
    }
  }
  return { fields: Object.fromEntries(Object.entries(fields).filter(([,v]) => v)) as Fields,texts };
}
