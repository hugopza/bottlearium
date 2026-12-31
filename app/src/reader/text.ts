export const plain = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9%.,]+/g, ' ').trim();
export const words = (value: string) => plain(value).replace(/[.,%]/g, ' ').split(' ').filter((word) => word.length > 1);

export function chooseText(target: 'name' | 'producer', text: string, name: string, producer: string) {
  if (target === 'producer') return { producer: text };
  return producer && plain(text) === plain(producer) ? { name: producer, producer: name } : { name: text };
}

// Edit distance between two whole words.
export function whole(a: string, b: string) {
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] !== b[j - 1] ? 1 : 0));
    }
    previous = current;
  }
  return previous[b.length];
}

// Smallest edit distance of `word` against any stretch of `text`.
export function distance(word: string, text: string) {
  let previous: number[] = Array(text.length + 1).fill(0);
  for (let i = 1; i <= word.length; i++) {
    const current = [i];
    for (let j = 1; j <= text.length; j++) {
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (word[i - 1] !== text[j - 1] ? 1 : 0));
    }
    previous = current;
  }
  return Math.min(...previous);
}

export const appears = (word: string, text: string) =>
  word.length < 4 ? text.split(' ').includes(word) : distance(word, text) <= (word.length < 6 ? 0 : word.length < 10 ? 1 : 2);
