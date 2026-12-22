/**
 * Endgame favorites — persists position IDs in AsyncStorage.
 * IDs are stable across pool regenerations.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { StorageKeys } from '../storage/StorageKeys.ts';
import { privateCacheMatches, privateDataScope, privateSessionReadable } from '../privateDataScope.ts';
import { captureProductAsyncStorage } from '../sqlitePreview/ownerStorageOperation.ts';
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';

function favoriteStorage(): KeyValueStorage {
  return captureProductAsyncStorage(AsyncStorage);
}

const KEY = StorageKeys.endgameFavorites.key;

let cache: Set<string> | null = null;
let cacheScope = -1;

async function load(storage: KeyValueStorage = favoriteStorage()): Promise<Set<string>> {
  if (!privateSessionReadable()) return new Set();
  const scope = privateDataScope();
  if (cache && cacheScope === scope && privateCacheMatches(cacheScope)) return cache;
  try {
    const raw = await storage.getItem(KEY);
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

async function persist(ids: Set<string>, storage: KeyValueStorage): Promise<void> {
  const scope = privateDataScope();
  if (!privateCacheMatches(scope)) throw new Error('sqlitepreview_stale_session');
  cache = ids;
  cacheScope = scope;
  await storage.setItem(KEY, JSON.stringify([...ids]));
  if (!privateCacheMatches(scope)) throw new Error('sqlitepreview_stale_session');
}

export async function isFavorite(positionId: string): Promise<boolean> {
  const storage = favoriteStorage();
  const set = await load(storage);
  return set.has(positionId);
}

export async function toggleFavorite(positionId: string): Promise<boolean> {
  const storage = favoriteStorage();
  const set = await load(storage);
  if (set.has(positionId)) {
    set.delete(positionId);
    await persist(set, storage);
    return false;
  }
  set.add(positionId);
  await persist(set, storage);
  return true;
}

export async function getFavoriteIds(): Promise<string[]> {
  const storage = favoriteStorage();
  const set = await load(storage);
  return [...set];
}

export async function removeFavorite(positionId: string): Promise<void> {
  const storage = favoriteStorage();
  const set = await load(storage);
  set.delete(positionId);
  await persist(set, storage);
}

export function clearFavoritesCache(): void {
  cache = null;
  cacheScope = -1;
}
