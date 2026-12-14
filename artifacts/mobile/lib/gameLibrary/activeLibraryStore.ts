/**
 * Lot 02C pass 6 — active GameLibraryStore resolver for product screens.
 *
 * Distributed builds keep the historical AsyncStorage singleton.
 * An isolated rehearsal session may inject a published SQLite-backed store
 * from ProductStorageBundle so the same screens exercise real product paths.
 */
import { GameLibraryStore, gameLibraryStore } from './GameLibraryStore.ts';

let injected: GameLibraryStore | null = null;
const listeners = new Set<() => void>();

export function getActiveGameLibraryStore(): GameLibraryStore {
  return injected ?? gameLibraryStore;
}

/** Bind a rehearsal / fixture store. Pass null to restore the historical singleton. */
export function setActiveGameLibraryStore(store: GameLibraryStore | null): void {
  if (injected === store) return;
  if (injected && injected !== store) {
    try {
      (injected as unknown as { published?: { retire: () => void } }).published?.retire();
    } catch {
      /* ignore */
    }
  }
  injected = store;
  for (const listener of listeners) listener();
}

export function subscribeActiveGameLibraryStore(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function hasInjectedGameLibraryStore(): boolean {
  return injected != null;
}
