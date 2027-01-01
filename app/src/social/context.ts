import { createContext, useContext } from 'react';
import type { ReactNode } from 'react';
import type { CollectionStore } from '../storage.ts';
import type { SocialApi } from './api.ts';

/** What Account.tsx gives to the app when a server is configured. */
export type AccountPart = {
  store: CollectionStore;
  /** The network of who is signed in. Without it, nobody is: everything stays in this browser. */
  api?: SocialApi;
  /** Flush a newly saved memory or fetch one just accepted. */
  sync?: (memory: string) => Promise<boolean>;
  /** The only way to take a photo away from a bottle or a memory. */
  removePhotos: (id: string, ids: string[]) => Promise<void>;
  /** Called when something arrives from another device. */
  watch: (refresh: () => Promise<void>) => (() => void) | undefined;
  /** Its own pages, under #/perfil/. */
  page: (id: string) => ReactNode;
};

export type Session = {
  /** Undefined when no server is configured. */
  account?: AccountPart;
  api: SocialApi;
  store: CollectionStore;
  collection: Awaited<ReturnType<CollectionStore['snapshot']>>;
  refresh: () => Promise<void>;
  /** Ids of the user's favourite bottles, in order. */
  favorites: string[];
  setFavorites: (ids: string[]) => void;
  /** A short message that goes away on its own. */
  notify: (message: string) => void;
};

export const SessionContext = createContext<Session | null>(null);

export function useSession() {
  return useContext(SessionContext)!;
}

export const failure = 'No s’ha pogut desar. Torna-ho a provar.';
