import { extractLabel } from './fields.ts';
import { distance, plain, whole } from './text.ts';
import type { Field, Fields, Known, Line, Reading } from './types.ts';

/** The front names the bottle. The back only adds what is missing; when they disagree the front stays, to be checked. */
export function mergeFields(front: Fields = {}, back: Fields = {}): Fields {
  const merged: Record<string, Field<unknown>> = { ...front };
  for (const [key, field] of Object.entries(back)) {
    if (key === 'name' || key === 'producer') continue;
    const own = merged[key];
    if (!own) merged[key] = field;
    else if (own.value !== field.value) merged[key] = { ...own, review: true };
  }
  return merged as Fields;
}

const compact = (text: string) => plain(text).replace(/[^a-z0-9]/g, '');

/** The same words as the other label prints them, where fine lettering and accents are read better. Never other words. */
export function spelledAs(text: string, lines: Line[]) {
  const wanted = compact(text), slack = wanted.length >= 10 ? 1 : 0;
  if (wanted.length < 5) return text;
  const found: { words: string; far: number; score: number }[] = [];
  for (const line of lines) {
    if (line.score < 0.9) continue;
    const list = line.text.split(/\s+/);
    for (let from = 0; from < list.length; from++) for (let to = from + 1; to <= Math.min(list.length, from + 7); to++) {
      const words = list.slice(from, to).join(' ').replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''), size = compact(words).length;
      if (Math.abs(size - wanted.length) > slack) continue;
      const far = whole(compact(words), wanted);
      if (far <= slack) found.push({ words, far, score: line.score });
    }
  }
  // A reading loses accents far more often than it invents them.
  const accents = (value: string) => value.normalize('NFD').replace(/[^\p{M}]/gu, '').length;
  const [best] = found.sort((a, b) => a.far - b.far || accents(b.words) - accents(a.words) || b.score - a.score);
  if (!best) return text;
  const shouting = (value: string) => value === value.toLocaleUpperCase();
  if (!shouting(best.words) || shouting(text)) return best.words;
  return best.words.split(' ').map((word, at) => (at && /^(de|del|dels|la|el|les|du|des|di|i|y)$/i.test(word) ? word.toLocaleLowerCase()
    : word.toLocaleLowerCase().replace(/\p{L}/u, (letter) => letter.toLocaleUpperCase()))).join(' ');
}

/** "Torre Antiga" in front, and "Torre Antiga Can Prova" behind: the longer one, if the front has the other words as well. */
function completed(name: string, front: Line[], back: Line[]) {
  const own = compact(name), all = front.map(({ text }) => compact(text)).join(' ');
  if (own.length < 5) return name;
  const longer = back.find(({ text, score }) => {
    const [before, after, ...more] = compact(text).split(own);
    return score >= 0.9 && text.split(/\s+/).length <= 6 && after !== undefined && !more.length && (before || after)
      && [before, after].every((part) => !part || (part.length >= 4 && all.includes(part)));
  });
  return longer ? spelledAs(longer.text, [longer]) : name;
}

/** What both labels say together. The one behind often names the maker, which tells it apart from the name in front. */
export function mergeReadings(front?: Pick<Reading, 'fields' | 'texts' | 'lines'> | null, back?: Pick<Reading, 'fields' | 'lines'> | null, known: Partial<Known> = {}): Pick<Reading, 'fields' | 'texts'> {
  const maker = back?.fields.producer;
  if (!front || !back) return { fields: mergeFields(front?.fields, back?.fields), texts: front?.texts ?? [] };
  const own = maker && front.lines.find(({ text, score }) => {
    const seen = compact(text), whom = compact(maker.value);
    return score >= 0.55 && seen.length >= 5 && distance(seen, whom) <= Math.floor(seen.length / 5);
  });
  const label = own ? extractLabel(front.lines, { ...known, knownProducers: [...known.knownProducers ?? [], own.text] }) : front;
  const fields = mergeFields(label.fields, back.fields);
  if (fields.name) fields.name = { ...fields.name, value: completed(spelledAs(fields.name.value, back.lines), front.lines, back.lines) };
  if (own && maker) {
    // As the front has it, with or without "Celler", but whole.
    const short = maker.value.replace(/^(?:cellers?|bodegas?|domaine|château|cantina|weingut)\s+(?=\S+\s)/i, '');
    fields.producer = { ...maker, value: distance(compact(own.text).slice(0, 5), compact(short).slice(0, 5)) <= 1 ? short : maker.value, review: true };
  }
  else if (!fields.producer && maker && compact(maker.value) !== compact(fields.name?.value ?? '')) fields.producer = { ...maker, review: true };
  return { fields, texts: label.texts.map((text) => spelledAs(text, back.lines)) };
}
