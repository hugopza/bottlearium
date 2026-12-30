// "Do I already have it?" Candidates with a score; an empty list means no convincing match.
import type { BottleView } from '../model.ts';
import { appears, plain, words } from './text.ts';
import type { Reading } from './types.ts';

export function findOwned(read: Pick<Reading, 'lines'>, bottles: BottleView[]) {
  // Raw lines only: a field may carry the user's own stored spelling, which must not count as evidence.
  const text = plain(read.lines.map((line) => line.text).join(' ')).replace(/[.,%]/g, ' ');
  const named = bottles.map((bottle) => ({
    bottle,
    name: [...new Set(words(`${bottle.product.name} ${bottle.edition.name ?? ''}`))],
    producer: words(bottle.product.producer ?? ''),
  }));
  // Words shared by many bottles in the collection tell them apart less.
  const weight = (word: string) => 1 / named.filter((n) => n.name.includes(word) || n.producer.includes(word)).length;
  const part = (list: string[]) => list.reduce((sum, word) => sum + (appears(word, text) ? weight(word) : 0), 0)
    / (list.reduce((sum, word) => sum + weight(word), 0) || 1);
  return named.map(({ bottle, name, producer }) => {
    const byName = part(name);
    return { bottle, byName, score: producer.length ? 0.8 * byName + 0.2 * part(producer) : byName };
  }).filter((candidate) => candidate.byName >= 0.6 && candidate.score >= 0.55)
    .sort((a, b) => b.score - a.score)
    .map((candidate) => candidate.bottle);
}
