import { createContext, useContext } from 'react';
import type { CollectionStore } from '../storage.ts';
import type { SocialApi } from './api.ts';

export type Session = {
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
