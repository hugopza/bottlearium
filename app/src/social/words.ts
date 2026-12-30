// The words the network uses for following. Change them here and they change everywhere.
export const words = {
  followers: { one: 'tastador', many: 'tastadors', title: 'Tastadors' },
  following: { one: 'celler', many: 'cellers', title: 'Cellers' },
};

export const plural = (count: number, { one, many }: { one: string; many: string }) =>
  `${count.toLocaleString('ca')} ${count === 1 ? one : many}`;

/** Plain meaning of each list, for its subtitle and for screen readers. */
export const meaning = {
  followers: (name?: string) => name ? `Persones que segueixen ${name}` : 'Persones que et segueixen',
  following: (name?: string) => name ? `Persones que ${name} segueix` : 'Persones que segueixes',
};
