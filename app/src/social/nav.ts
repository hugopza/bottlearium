import { useSyncExternalStore } from 'react';

// Pages remember where they were scrolled, and Back goes where the user really came from.
const paths: string[] = [];
const scrolls: number[] = [];
const listeners = new Set<() => void>();
let position = 0;

export function getPath() {
  return location.hash.replace(/^#\/?/, '').replace(/\/$/, '') || 'inici';
}

let path = getPath();

const isForm = (value: string) => /^escaneja|\/(edita|nou)$/.test(value);

function mark(index: number) {
  position = index;
  paths[index] = path;
  history.replaceState({ ...history.state, position: index }, '');
}

export function startNavigation(onChange: () => void) {
  history.scrollRestoration = 'manual';
  mark(typeof history.state?.position === 'number' ? history.state.position : 0);
  const onScroll = () => { scrolls[position] = window.scrollY; };
  const onRoute = () => {
    path = getPath();
    const known = history.state?.position;
    if (typeof known === 'number') mark(known);
    else {
      mark(position + 1);
      scrolls.length = position;
      paths.length = position + 1;
    }
    for (const listener of listeners) listener();
    onChange();
  };
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('hashchange', onRoute);
  return () => {
    window.removeEventListener('scroll', onScroll);
    window.removeEventListener('hashchange', onRoute);
  };
}

export const savedScroll = () => scrolls[position] ?? 0;

export function usePath() {
  return useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => path);
}

/** Goes back when the previous page is a page to look at; otherwise, to the given one. */
export function goBack(fallback: string) {
  const previous = paths[position - 1];
  if (previous && !isForm(previous)) history.back();
  else location.hash = fallback;
}

/** Changes the address without adding a step to go back through. */
export function replacePath(href: string) {
  history.replaceState(history.state, '', href);
  window.dispatchEvent(new HashChangeEvent('hashchange'));
}
