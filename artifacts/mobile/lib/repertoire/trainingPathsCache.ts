/**
 * Cache trainingPaths from buildRepertoire to avoid re-parsing the same PGN
 * on every hub / stats / review navigation.
 */
import { privateCacheMatches, privateDataScope } from '../privateDataScope.ts';
import type { ContinueLinePath } from '../continueLine/types.ts';
import { buildRepertoire } from './repertoireTree.ts';

const MAX_ENTRIES = 64;

type CacheEntry = {
  paths: ContinueLinePath[];
  /** Cheap fingerprint — length + head/tail slice. */
  fingerprint: string;
  scope: number;
};

const cache = new Map<string, CacheEntry>();

function fingerprint(pgnText: string): string {
  const n = pgnText.length;
  if (n <= 96) return pgnText;
  return `${n}:${pgnText.slice(0, 48)}:${pgnText.slice(-48)}`;
}

function cacheKey(pgnText: string): string {
  return fingerprint(pgnText);
}

/** Return cached training paths for a PGN, parsing at most once per fingerprint. */
export function cachedTrainingPathsForPgn(pgnText: string): ContinueLinePath[] {
  const key = cacheKey(pgnText);
  const hit = cache.get(key);
  if (hit && hit.fingerprint === key && privateCacheMatches(hit.scope)) {
    // Refresh LRU order
    cache.delete(key);
    cache.set(key, hit);
    return hit.paths;
  }
  let paths: ContinueLinePath[] = [];
  try {
    paths = buildRepertoire(pgnText).trainingPaths ?? [];
  } catch {
    paths = [];
  }
  if (cache.size >= MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest != null) cache.delete(oldest);
  }
  cache.set(key, { paths, fingerprint: key, scope: privateDataScope() });
  return paths;
}

/** Invalidate a single PGN (e.g. after annotate/import). */
export function invalidateTrainingPathsCache(pgnText?: string): void {
  if (!pgnText) {
    cache.clear();
    return;
  }
  cache.delete(cacheKey(pgnText));
}

/** Test helper. */
export function trainingPathsCacheSize(): number {
  return cache.size;
}
