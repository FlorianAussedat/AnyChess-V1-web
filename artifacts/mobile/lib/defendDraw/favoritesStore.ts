/**
 * Endgame favorites — persists position IDs in AsyncStorage.
 * IDs are stable across pool regenerations.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { StorageKeys } from '../storage/StorageKeys.ts';
import { privateCacheMatches, privateDataScope, privateSessionReadable } from '../privateDataScope.ts';
import { liveOwnerSession } from '../sqlitePreview/ownerSessionContext.ts';
import { bindOwnerKeyValueStorage } from '../sqlitePreview/guestKeyValueStorage.ts';

function favoriteStorage() {
  const session = liveOwnerSession();
  return session ? bindOwnerKeyValueStorage(session) : AsyncStorage;
}

const KEY = StorageKeys.endgameFavorites.key;

let cache: Set<string> | null = null;
let cacheScope = -1;

async function load(): Promise<Set<string>> {
  if (!privateSessionReadable()) return new Set();
  const scope = privateDataScope();
  if (cache && cacheScope === scope && privateCacheMatches(cacheScope)) return cache;
  try {
    const raw = await favoriteStorage().getItem(KEY);
    if (!privateCacheMatches(scope)) return new Set();
    cache = new Set(raw ? JSON.parse(raw) as string[] : []);
    cacheScope = scope;
  } catch {
    if (!privateCacheMatches(scope)) return new Set();
    cache = new Set();
    cacheScope = scope;
  }
  return cache;
}

async function persist(ids: Set<string>): Promise<void> {
  const scope = privateDataScope();
  if (!privateCacheMatches(scope)) throw new Error('sqlitepreview_stale_session');
  cache = ids;
  cacheScope = scope;
  await favoriteStorage().setItem(KEY, JSON.stringify([...ids]));
  if (!privateCacheMatches(scope)) throw new Error('sqlitepreview_stale_session');
}

export async function isFavorite(positionId: string): Promise<boolean> {
  const set = await load();
  return set.has(positionId);
}

export async function toggleFavorite(positionId: string): Promise<boolean> {
  const set = await load();
  if (set.has(positionId)) {
    set.delete(positionId);
    await persist(set);
    return false;
  }
  set.add(positionId);
  await persist(set);
  return true;
}

export async function getFavoriteIds(): Promise<string[]> {
  const set = await load();
  return [...set];
}

export async function removeFavorite(positionId: string): Promise<void> {
  const set = await load();
  set.delete(positionId);
  await persist(set);
}

export function clearFavoritesCache(): void {
  cache = null;
  cacheScope = -1;
}
