// Label lines -> form fields. Generic rules only.
// Name: always the best proposal, for the user to correct. Producer, year, volume, strength and origin: empty beats invented.
import type { Category } from '../model.ts';
import { distance,plain,whole } from './text.ts';
import type { Field,Fields,Line } from './types.ts';

type Plain=Line&{ p: string; };
type Found<T>={ value: T; confidence: number; };
type Block={ text: string; p: string; score: number; height: number; weight: number; twice: boolean; };

// Broad regions give way to a narrower one on the same label.
const REGIONS=['Catalunya','Castilla y León','Castilla','Extremadura','Andalucía','Bordeaux','Bourgogne','Languedoc','Roussillon','Provence','Val de Loire','Sud de France','Toscana','Piemonte','Veneto','Puglia','Sicilia','Sardegna','Abruzzo','Verona','Porto','Antilles'];
const ORIGINS=[...REGIONS,'Empordà','Priorat','Penedès','Montsant','Terra Alta','Costers del Segre','Conca de Barberà','Pla de Bages','Alella','Tarragona','Binissalem','Mallorca',
  'Rioja','Ribera del Duero','Rueda','Rías Baixas','Ribeira Sacra','Ribeiro','Valdeorras','Monterrei','Bierzo','Toro','Cigales','Arribes','Jumilla','Yecla','Bullas','Alicante','Valencia','Utiel-Requena','Manchuela','Almansa','Somontano','Navarra','Cariñena','Campo de Borja','Calatayud','La Mancha','Valdepeñas','Méntrida','Vinos de Madrid','Ribera del Guadiana','Jerez','Montilla-Moriles','Málaga','Condado de Huelva','Txakoli',
  'Médoc','Haut-Médoc','Margaux','Pauillac','Saint-Julien','Saint-Estèphe','Saint-Émilion','Pomerol','Fronsac','Graves','Pessac-Léognan','Entre-Deux-Mers','Côtes de Bourg','Blaye','Sauternes','Barsac','Monbazillac','Jurançon','Bergerac','Cahors','Gaillac','Madiran','Fronton','Buzet',
  'Chablis','Mâcon','Mercurey','Meursault','Pommard','Beaune','Beaujolais','Brouilly','Fleurie','Morgon','Côtes du Rhône','Châteauneuf-du-Pape','Gigondas','Vacqueyras','Crozes-Hermitage','Tavel','Lirac','Ventoux','Luberon','Clairette de Die','Côtes de Provence','Bandol','Cassis','Méditerranée',
  'Sancerre','Pouilly-Fumé','Muscadet','Anjou','Cabernet d’Anjou','Saumur','Saumur-Champigny','Chinon','Bourgueil','Touraine','Vouvray','Alsace','Champagne','Pays d’Oc','Corbières','Minervois','Fitou','Faugères','Saint-Chinian','Limoux','Banyuls','Maury','Rivesaltes','Muscat de Rivesaltes','Côtes du Roussillon','Pineau des Charentes','Côtes de Gascogne',
  'Chianti','Chianti Classico','Barolo','Barbaresco','Asti','Gavi','Montalcino','Montepulciano d’Abruzzo','Bolgheri','Vernaccia di San Gimignano','Valpolicella','Bardolino','Soave','Conegliano Valdobbiadene','Franciacorta','Collio','Trentino','Alto Adige','Lambrusco','Orvieto','Frascati','Primitivo di Manduria','Salento','Etna','Marsala',
  'Douro','Dão','Alentejo','Bairrada','Vinho Verde','Setúbal','Madeira','Mosel','Rheingau','Rheinhessen','Pfalz','Franken','Baden','Württemberg','Nahe','Wachau','Burgenland','Kamptal','Kremstal','Tokaj','Morava',
  'Mendoza','Salta','Maipo','Colchagua','Casablanca','Barossa','Coonawarra','Margaret River','Marlborough','Hawke’s Bay','Central Otago','Napa Valley','Sonoma','Stellenbosch',
  'Speyside','Islay','Highlands','Kentucky','Tennessee','Cognac','Armagnac','Calvados','Jamaica','Barbados','Martinique','Guadeloupe','Cuba'];
// Places on a map that are also ordinary words or addresses: only next to a word that makes them a denomination.
const AMBIGUOUS=new Set(['toro','valencia','tarragona','alicante','cassis','baden','porto','graves','madeira','malaga','margaux','verona','provence','castilla','salta','etna','mallorca','anjou','maury','nahe','franken','cuba','tennessee','madiran','casablanca']);
// Order matters: a spirit word wins over a colour word ("rhum blanc" is rum).
const CATEGORIES: [Category,string][]=[['whisky','whisky|whiskey|bourbon|single malt|scotch'],['rum','rum|rhum|ron'],['gin','gin'],['vodka','vodka'],['tequila','tequila|mezcal'],
['brandy','brandy|cognac|armagnac|brandi'],['beer','beer|cervesa|cerveza|biere|birra|lager|ipa'],['sparkling','cava|champagne|prosecco|brut|cremant|espumoso|escumos|spumante'],
['rose','vi rosat|vino rosado|vin rose|rose wine|rosat|rosado|rosato'],['red','vi negre|vino tinto|tinto|vin rouge|rouge|red wine|vino rosso|rosso'],['white','vi blanc|vino blanco|vin blanc|white wine|vino bianco|vinho branco|weisswein|bile']];
const FOUNDED=/\b(since|depuis|desde|des de|est|estd|established|founded|fundad[ao]|fundat|anno|dal|seit|maison fondee)\b/;
const GRAPES='garnatxa|garnacha|grenache|tempranillo|ull de llebre|carinyena|samso|cabernet|sauvignon|merlot|syrah|shiraz|chardonnay|macabeu|xarel lo|parellada|albarino|verdejo|riesling|pinot|noir|gris|primitivo|monastrell|malbec|moscatell?|muscat|bobal|mencia|graciano|mazuelo|viura|godello|treixadura|carmenere|viognier|marsanne|roussanne|semillon|chenin|gamay|cinsault|mourvedre|carignan|sangiovese|nebbiolo|barbera|trebbiano|vermentino|glera|weissburgunder|spatburgunder|grauburgunder|silvaner|dornfelder|gewurztraminer|zinfandel|touriga|alvarinho|pinotage|negra|tinta|blanca';
// Words that describe a bottle but never name it on their own.
const GENERIC=new RegExp(`^(?:(?:${GRAPES}|vi|vino|vin|wine|dolc|dulce|sec|seco|negre|tinto|rouge|red|blanc|blanco|white|rosat|rosado|rose|brut|nature|reserva|crianza|criança|gran|denominacio|denominacion|denomination|origen|origine|controlee|appellation|indicazione|indication|indicacion|geografica|geographique|protetta|protegee|protegida|zero|sulfites|sulfits|sulfitos|contains|contient|conte|contiene|do|doc|docg|aoc|igp|igt|spain|espana|france|italia|italy|product|produce|produit|produced|bottled|embotellat|embotellado|imported|importe|original|premium|quality|genuine|traditionnel|traditional|triple|distilled|pure|grain|de|del|dels|d|l|la|el|les|du|des|of|the|and|by|i|y|et|vodka|rum|rhum|ron|gin|whisky|whiskey|sans|alcool|alcohol|vol|alc|ml|cl|boisson|drink|spirit|spiced|tequila|mezcal|blanche|ambre|agricole|fruite|doux|demi|trocken|halbtrocken|lieblich|suss|dry|extra|london|tradition|award|winning|awarded|limited|edition|edicion|edicio|offert|offerte|aperitivo|aperitif|aperitiu|cocktail|tennessee|straight|bourbon|rye|blend|finest|classic|authentic|reposado|anejo|bianco|rosso|rosato|secco|dolce|frizzante|spumante|cava|champagne|joven|roble|barrica|seleccion|nuevo|new|recipe|flavoured|hecho|made|en|in|a|au|aux|con|avec|with|gold|silver|dark|black|single|malt|aged|blended|island)(?: |$))+$`);
const PRODUCER=/\b(celler|cellers|bodega|bodegas|chateau|domaine|cantina|cantine|tenuta|weingut|winery|vineyards|distillery|distilleria|destilerias?|vins|vinyes i cellers)\b/;
const COMMON='dolc dulce negre tinto blanc blanco white rouge rosat rosado reserva crianza denominacio denomination origen origine controlee appellation original premium quality vodka whisky bordeaux sans alcool triple distilled gold spiced flavour boisson gourmande geografica protetta traditionnel imported tradition tequila aperitivo edition limited agricole trocken distillery winning'.split(' ');
// Words that mark a cuvée: when two blocks compete, the one with them is the wine's name, the other its maker.
const CUVEE=/\b(seleccio|seleccion|selection|selezione|vinyes velles|vinas viejas|vieilles vignes|old vines|cuvee|reserva|reserve|riserva|finca|vinya|vina|collection)\b/;
// A line naming a country is where it is made, not who makes it.
const COUNTRY=/\b(sweden|finland|russia|france|franca|francia|italia|italy|spain|espana|espanya|germany|poland|scotland|ireland|portugal|mexico|argentina|chile|australia|new zealand|south africa|usa|united states|canada|japan)\b/;
const APPELLATION=/\b(?:d\s*\.\s*o\.|a\.o\.|i\.g\.|(?:do|docg?|dop|aoc|aop|igp|igt|denominacion?|denomination|appellation)\b)/;
const PHRASES=['vidolc','vinegre','vinblanc','vinrosat','vinotinto','vinoblanco','vinrouge'];
const CONNECTORS=/^(de|del|dels|d|la|el|les|du|des|di|of|y|i|&)$/;
const SPIRITS=['whisky','rum','gin','vodka','tequila','brandy'];
// "Embotellat per ...", "mis en bouteille par ...": what follows is the maker, and the line is never a name.
const BOTTLED=/(?:elabora[dt]\w*|embotell?a[dt]\w*|produ[ií]\w*|produced|prodotto|imbottigliat\w*|bottled|mis en bouteille\w*|vinifi\w*|engarrafad\w*|erzeugerabf\S*|gutsabf\S*|abgef\S*)/iu;
const MAKER=new RegExp(`${BOTTLED.source}.{0,40}?[\\s.](?:per|por|par|by|da|von|durch)[\\s:]+(.+)`,'iu');
const LEGAL=/[\s,]+(?:s\.? ?c\.? ?p|s\.? ?a\.? ?[ut]?|s\.? ?l\.? ?[ulp]?|s\.? ?c\.? ?c\.? ?l|s\.? ?r\.? ?l|s\.? ?a\.? ?s|gmbh|ltd|inc|llc|earl|gaec|sccl)(?:[\s.,].*)?$/iu;
// Words that name something only together with their neighbour: "Domaine" + "de" + "...".
const HEAD=/^(?:(?:domaine|chateau|castillo|castell|cellier|mas|masia|can|clos|reserve|reserva|cuvee|finca|vina|vinya|villa|saint|st|san|santa|the|le|la|les|el|els|los|las|gris|cotes?|vin|cellers?|bodegas?|cantina|don|jack|captain)(?: (?:de|du|des|del|della|di|d|la|le|les|el))*)$/;
// Generic words of a label. A near miss of one of them, and only of them, is put right.
const LEXICON=`selecció selección sélection selezione selection vinyes velles viñas viejas vieilles vignes reserva reserve réserve riserva crianza criança cuvée domaine château bodegas bodega celler cellers cellier celliers castillo cantina
  denominació denominación appellation contrôlée origen origine empordà priorat penedès montsant garnatxa garnacha grenache tempranillo carinyena cariñena cabernet sauvignon merlot syrah chardonnay macabeu xarel·lo parellada moscatell moscatel verdejo albariño
  negre blanc rosat dolç dulce tinto blanco rosado rouge ecològic ecológico natural barrica roble brut nature vermut tequila vodka whisky whiskey bourbon original special premium distillery winery vineyard vineyards collection finca vinya viña`.split(/\s+/);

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
const lexicon=new Map(LEXICON.map(w => [plain(w).replace(/ /g,''),w]));
/** "Sclecció" is "Selecció": one letter wrong in a long generic word. A correct word, or a name, is left alone. */
export function repair(text: string) {
  return text.replace(/[\p{L}·]{6,}/gu,word => {
    const p=plain(word).replace(/ /g,'');
    if(lexicon.has(p)) return word;
    // The whole word, not a part of it: same length, or one letter lost or added.
    const near=[...lexicon].filter(([w]) => w.length>=6&&Math.abs(w.length-p.length)<=1&&w.at(-1)===p.at(-1)&&whole(w,p)===1);
    if(near.length!==1) return word;
    const right=near[0][1];
    return word===word.toLocaleUpperCase()? right.toLocaleUpperCase():/^\p{Lu}/u.test(word)? right[0].toLocaleUpperCase()+right.slice(1):right;
  });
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

/** Pieces of one printed line that the detector left apart: "CASTELL" "D'EN" "PERE". Numbers and prices stay as they are. */
export function rows(lines: Line[]): Line[] {
  const left=[...lines].sort((a,b) => a.x-b.x),out: Line[]=[];
  while(left.length) {
    let row=left.shift()!;
    for(let at=0;at<left.length;) {
      const next=left[at],high=Math.max(row.height,next.height),gap=next.x-next.width/2-(row.x+row.width/2);
      const slope=Math.tan(((row.angle??0)+(next.angle??0))/2),level=Math.abs(next.y-row.y-slope*(next.x-row.x))<high*.35;
      if(!level||Math.min(row.height,next.height)<high*.6||gap>high*.9||gap<-high||/\d/.test(row.text+next.text)||Math.min(row.score,next.score)<.6) { at++; continue; }
      const start=row.x-row.width/2,end=next.x+next.width/2,share=row.text.length/(row.text.length+next.text.length);
      row={ text: `${row.text} ${next.text}`,score: row.score*share+next.score*(1-share),x: (start+end)/2,y: (row.y+next.y)/2,width: end-start,height: high,angle: row.angle };
      left.splice(at,1);
      at=0;
    }
    out.push(row);
  }
  return out.sort((a,b) => a.y-b.y||a.x-b.x);
}

/** The maker named by "Embotellat per ...", without its legal form or its address. */
function makerOf(lines: Line[]): Found<string>|undefined {
  for(const l of lines) {
    if(l.score<.85||/import|distribu/i.test(l.text)) continue;
    const text=l.text.match(MAKER)?.[1].split(/ [-–|·] |[,;:|(]|\d/)[0].replace(LEGAL,'').replace(/[^\p{L})]+$/u,'').trim();
    const list=text?.split(/\s+/)??[];
    if(!text||list.length>6||compact(text).length<5||!list.some(w => w.length>=4&&!GENERIC.test(plain(w)))) continue;
    const title=text===text.toLocaleUpperCase()? list.map((w,i) => i&&CONNECTORS.test(plain(w))? w.toLocaleLowerCase():w[0]+w.slice(1).toLocaleLowerCase()).join(' '):text;
    return { value: title,confidence: l.score*.9 };
  }
}

/** Whether what the label says is a sweet wine. One loose "dolç" in a description is not enough, and "sec" is a no. */
export function sweetness(lines: Line[],{ volume,abv,amber=false }: { volume?: number; abv?: number; amber?: boolean; }={}): number|undefined {
  const sure=lines.map(l => ({ ...l,p: plain(l.text) })).filter(l => l.score>=.75),all=sure.map(l => l.p.replace(/[.,]/g,' ').replace(/ +/g,' ')).join(' | '),glued=all.replace(/ /g,'');
  if(/(^| )(brut|cava|champagne|cremant|cider|cidre|sidra|beer|cervesa|cerveza|vermut|vermouth|licor|liqueur|ratafia|sangria|aperitivo)( |$)/.test(all)) return;
  if(/(^| )(vi dolc|vino dulce|vins? doux|sweet wine|dessert wine|late harvest|vendanges? tardives?|vendimia tardia|verema tardana|mistela|misteles?|beerenauslese|trockenbeerenauslese|eiswein|ice ?wine|sauternes|barsac|monbazillac|banyuls|maury|rivesaltes|passito|recioto|vin santo|tokaji aszu|aszu)( |$)/.test(all)
    ||/vidolc|vinodulce|vindoux|pedroximenez|muscatderivesaltes|lateharvest/.test(glued)) return .9;
  if(/(^| )(sec|seco|seca|dry|secco|trocken)( |$)/.test(all)) return;
  // A short line of its own ("Dolç", "Moscatell dolç") is a statement; inside a sentence it may only be a flavour.
  if(sure.some(l => l.p.split(' ').length<=3&&/(^| )(dolc|dulce|doux|dolce|sweet|liquoreux|moelleux)( |$)/.test(l.p))) return .8;
  if(!/(^| )(dolc|dulce|doux|dolce|sweet)( |$)/.test(all)) return;
  const signs=[volume===500||volume===375,abv!==undefined&&abv>=14&&abv<=22,amber].filter(Boolean).length;
  return signs>=2? .7:undefined;
}

export function extractLabel(lines: Line[],{ now=new Date().getFullYear(),knownProducers=[],knownNames=[] }: Options={}) {
  lines=lines.map(l => ({ ...l,text: repair(l.text) }));
  const joined=rows(lines);
  const all=lines.map(l => ({ ...l,p: plain(l.text) })).filter(l => l.score>=.6&&l.p);
  const near=(a: Line,b: Line) => Math.abs(a.y-b.y)<2.2*Math.max(a.height,b.height)&&Math.abs(a.x-b.x)<Math.max(a.width,b.width);

  const years: Found<string>[]=[],volumes: Found<number>[]=[],abvs: Found<number>[]=[];
  const table=lines.some(l => /kcal|\d ?kj|\bkj\b/i.test(l.text));
  for(const l of all) {
    const year=l.p.match(/(?:^| )((?:19[5-9]|20\d)\d)(?= |$)/);
    if(year&&+year[1]<=now&&l.score>=.9&&!/©|\b(lot|ans|anys|years|anos)\b/.test(l.p)&&!all.some(o => (o===l||near(l,o))&&FOUNDED.test(o.p))) years.push({ value: year[1],confidence: l.score });
    // The "℮" that follows a volume is often read as a letter. A table of energy speaks of 100 ml, not of the bottle.
    if(!/kcal|kj|energ|100 ?ml ?[:=]/.test(l.p)) for(const m of l.p.matchAll(/(?:^|[^\d.,])(\d{1,4}(?:[.,]\d{1,2})?) ?(ml|cl|l|litres?|litros?)[ec]?(?![a-z])/g)) {
      const ml=Math.round(parseFloat(m[1].replace(',','.'))*(m[2]==='ml'? 1:m[2]==='cl'? 10:1000));
      if(VOLUMES.includes(ml)&&!(ml===100&&table)&&l.score>=.7) volumes.push({ value: ml,confidence: l.score });
    }
    const abv=l.p.match(/(?:^|[^\d.,])(\d{1,2}(?:[.,]\d)?)0? ?(?:%|° ?(?=vol|alc))/);
    if(abv&&(/\b(vol|alc)|% ?(vol|alc)|alc\.|vol\b/.test(l.p)||/^\D{0,4}[\d.,]+ ?% ?\w{0,2} ?[vy]?o?[l1i]?\.?$/.test(l.p))&&l.score>=.75) {
      const v=parseFloat(abv[1].replace(',','.'));
      if(v>=4&&v<=70) abvs.push({ value: v,confidence: l.score });
    }
  }

  const DENOMINATION=/\b(denominaci|denomination|denominazione|appellation|origen|origine|protegida|protegee|protetta|d\.?o\.?c?\b|aoc|aop|igp|vin de|vino de|vi de)/;
  const denominated=all.some(l => DENOMINATION.test(l.p));
  const glued=(p: string) => p.replace(/[^a-z0-9]/g,'');
  // Also names printed on two lines.
  const spoken=[...all,...joined.map(l => ({ ...l,p: plain(l.text) })).filter(l => l.score>=.6&&l.p)];
  for(const a of [...spoken]) for(const b of all) if(a!==b&&b.y>a.y&&b.y-a.y<1.6*Math.max(a.height,b.height)&&Math.abs(a.x-b.x)<Math.max(a.width,b.width)/2&&Math.min(a.height,b.height)>.5*Math.max(a.height,b.height)) {
    spoken.push({ ...a,p: `${a.p} ${b.p}`,height: Math.min(a.height,b.height),score: Math.min(a.score,b.score) });
  }
  const origins: (Found<string>&{ size: number; official: boolean; })[]=[];
  for(const name of ORIGINS) {
    const o=plain(name),g=glued(o);
    for(const l of spoken) {
      if(l.score<.75||(AMBIGUOUS.has(o)&&!DENOMINATION.test(l.p)&&!(l.p===o&&denominated))||/https?|www|@/.test(l.p)) continue;
      const said=` ${l.p.replace(/[.,]/g,' ')} `.includes(` ${o} `)||(g.length>=7&&glued(l.p).includes(g))||(g.length>=7&&Math.abs(l.p.length-o.length)<=1&&distance(o,l.p)<=1)||(g.length>=12&&distance(g,glued(l.p))<=2);
      if(said) origins.push({ value: name.replace(/’/g,"'"),size: l.height,confidence: l.score,official: DENOMINATION.test(l.p) });
    }
  }
  // "Muscat de Rivesaltes" says more than "Rivesaltes", and a denomination more than the region it is in.
  const longest=origins.filter(o => !origins.some(b => b.value!==o.value&&plain(b.value).includes(plain(o.value))));
  const narrow=longest.filter(o => !REGIONS.includes(o.value)),kept=narrow.length? narrow:longest,official=kept.filter(o => o.official);
  let origin=only(kept);
  if(!origin&&official.length) origin=only(official);
  if(origin) origin.review||=!kept.some(o => o.value===origin.value&&o.confidence>=.95);

  let category: Field<Category>|undefined;
  for(const [value,pattern] of CATEGORIES) {
    const hit=all.filter(l => l.score>=.8&&new RegExp(`(^| )(${pattern})( |$)`).test(l.p));
    if(hit.length) { category=field(value,Math.max(...hit.map(l => l.score))); break; }
  }

  // The colour of its kind of drink says less than the sweetness: a "vi blanc dolç" is a sweet wine.
  if(!category||['white','red','rose'].includes(category.value)) {
    const sweet=sweetness(all,{ volume: only(volumes)?.value,abv: only(abvs)?.value });
    if(sweet) category=field<Category>('sweet',sweet,true);
  }

  // Name and producer: the most prominent blocks of text that are not just a description.
  const originWords=ORIGINS.map(plain);
  // Tolerant on purpose: a misread "dolç" or "Bordeaux" must still count as description, not as a name.
  const describes=(p: string) => {
    const rest=originWords.reduce((t,o) => ` ${t} `.replace(` ${o} `,' ').trim(),p.replace(/[.,]/g,' ').replace(/ +/g,' ').trim());
    const joined=rest.replace(/ /g,'');
    return !rest||GENERIC.test(rest)||rest.split(' ').every(w => GENERIC.test(w)||(w.length>=4&&COMMON.some(g => whole(w,g)<=(w.length>=7? 2:1))))
      ||PHRASES.some(g => whole(g,joined)<=1)||originWords.some(o => o.length>=7&&whole(o,rest)<=(o.length>=10? 2:1));
  };
  const readable=joined.map(l => ({ ...l,p: plain(l.text) })).filter(l => l.score>=.55&&l.p.replace(/[^a-z]/g,'').length>=3&&!/\d{2}|%|\d *(?:ml|cl|l)\b|[a-z]\d|\d[a-z]/.test(l.p)&&!FOUNDED.test(l.p)&&!BOTTLED.test(l.text));
  const stacked=(a: Line,b: Line) => Math.abs(a.y-b.y)<1.6*Math.max(a.height,b.height)&&Math.abs(a.x-b.x)<Math.max(a.width,b.width)/2;
  // Capitals above and small letters below are two different things, unless the lettering is odd.
  const shape=(l: Line) => head(l as Plain)? 0:l.text===l.text.toLocaleUpperCase()? 1:/^(?:\p{Lu}?[\p{Ll}'’.-]+(?: |$))+$/u.test(l.text)? -1:0;
  const alike=(a: Plain,b: Plain) => Math.abs(a.p.length-b.p.length)<=3&&distance(a.p,b.p)<=2;
  const elsewhere=(a: Plain) => readable.filter(b => b!==a&&Math.abs(b.y-a.y)>2*a.height&&(alike(a,b)||(a.p.length>=4&&b.p.length>a.p.length&&b.p.length<=a.p.length+3&&b.p.includes(a.p))));
  // A sentence is small print or a slogan, rarely a name.
  const weight=(l: Plain) => l.height*l.score**2*(glued(l.p).length<4? .6:1)*(l.p.split(' ').length>=4? .5:1)*(elsewhere(l).length? 1.25:1);

  const place=(p: string) => COUNTRY.test(p)||APPELLATION.test(p)||originWords.includes(p);
  const head=(l: Plain) => HEAD.test(l.p);
  let candidates=readable.filter(l => (!describes(l.p)||head(l))&&!place(l.p)).sort((a,b) => weight(b)-weight(a));
  // Nothing but descriptions: the appellation itself is the best name there is, and then the grape or the kind.
  if(!candidates.some(l => !head(l)&&l.score>=.75)) candidates=readable.filter(l => originWords.some(o => l.p.includes(o))).sort((a,b) => weight(b)-weight(a));
  if(!candidates.length) candidates=readable.filter(l => l.score>=.8&&!COUNTRY.test(l.p)).sort((a,b) => weight(b)-weight(a));
  if(!candidates.length) candidates=readable.filter(l => !COUNTRY.test(l.p)).sort((a,b) => weight(b)-weight(a));

  const blocks: Block[]=[],used=new Set<Plain>();
  // Keep distinct lines even when fuzzy matching treats them as repeated readings.
  const options=candidates.map(l => ({ texts: [tidy(l.text)],weight: l.height*l.score,height: l.height,score: l.score }));
  for(const seed of [...candidates.filter(l => !head(l)),...candidates.filter(head)]) {
    if(used.has(seed)||candidates.some(o => used.has(o)&&alike(o,seed))) continue;
    const block=[seed];
    for(let grew=true;grew;) {
      grew=false;
      for(const l of candidates) if(!used.has(l)&&!block.includes(l)&&block.length<3&&l.p.split(' ').length<4&&seed.p.split(' ').length<4&&l.score>Math.max(.75,seed.score-.15)&&l.height>seed.height*(head(l)? .3:.65)&&l.height<seed.height*1.5&&!(shape(l)*shape(seed)<0)&&block.some(b => stacked(b,l)&&!alike(b,l))) { block.push(l); grew=true; }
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
  const plausible=(b: Block,top: Block) => b.score>=.75&&!place(b.p)&&!describes(b.p)&&b.height>=top.height*.3&&b.p.length>=4&&b.p.split(' ').length<=5;
  // Explicit maker evidence takes precedence over repetition and cuvée clues.
  const sure=(b: Block) => PRODUCER.test(b.p)||stored(b.text,knownProducers);
  let producerBlock=blocks.find(b => !place(b.p)&&sure(b)&&!HEAD.test(b.p));
  let inferred=false;
  let nameBlock=blocks.find(b => b!==producerBlock);
  // The big words of a spirit are its brand and its flavours: none of them says who makes it.
  if(!producerBlock&&nameBlock&&!spirit) {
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
  if(!nameBlock&&producerBlock) [nameBlock,producerBlock]=[producerBlock,undefined];

  const proposal=(block: Block|undefined,known: string[]) => {
    if(!block) return;
    const match=stored(block.text,known),sure=match||(block.twice&&block.score>=.95);
    return field(match||block.text,block.score*(sure? 1:.7),!sure);
  };
  const name=proposal(nameBlock,knownNames);
  let producer=proposal(producerBlock,knownProducers);
  const maker=makerOf(joined);
  if(maker&&(!producerBlock||!stored(producerBlock.text,knownProducers))) producer=field(stored(maker.value,knownProducers)??maker.value,maker.confidence,true);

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
