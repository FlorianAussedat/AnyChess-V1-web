/**
 * Optional in-memory cache for repertoire analysis reports.
 * Invalidated when repertoire content revisions change.
 */
import type { GameRepertoireReport } from './types.ts';

type CacheEntry = {
  report: GameRepertoireReport;
  repertoireFingerprint: string;
};

const cache = new Map<string, CacheEntry>();

export function repertoireFingerprint(
  lines: readonly { fileId: string; pathId: string; contentRevision?: number }[],
): string {
  return lines
    .map((l) => `${l.fileId}:${l.pathId}:${l.contentRevision ?? 0}`)
    .sort()
    .join('|');
}

export function getCachedGameRepertoireReport(
  gameId: string,
  userSide: 'white' | 'black',
  fingerprint: string,
): GameRepertoireReport | null {
  const key = `${gameId}:${userSide}`;
  const hit = cache.get(key);
  if (!hit) return null;
  if (hit.repertoireFingerprint !== fingerprint) {
    cache.delete(key);
    return null;
  }
  return hit.report;
}

export function setCachedGameRepertoireReport(
  gameId: string,
  userSide: 'white' | 'black',
  fingerprint: string,
  report: GameRepertoireReport,
): void {
  cache.set(`${gameId}:${userSide}`, { report, repertoireFingerprint: fingerprint });
}

export function invalidateGameRepertoireReports(gameId?: string): void {
  if (!gameId) {
    cache.clear();
    return;
  }
  for (const key of [...cache.keys()]) {
    if (key.startsWith(`${gameId}:`)) cache.delete(key);
  }
}

export function invalidateAllGameRepertoireReports(): void {
  cache.clear();
}
