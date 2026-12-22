/**
 * In-memory cache for repertoire analysis reports.
 * Fingerprint includes repertoire content revisions, game identity, side, account.
 */
import { privateCacheMatches, privateDataScope } from '../privateDataScope.ts';
import type { GameRepertoireReport } from './types.ts';

type CacheEntry = {
  report: GameRepertoireReport;
  fingerprint: string;
  scope: number;
};

const MAX_ENTRIES = 32;
const cache = new Map<string, CacheEntry>();

export type RepertoireFingerprintInput = {
  accountId?: string | null;
  gameId: string;
  gameFingerprint: string;
  gameUpdatedAt?: number | null;
  userSide: 'white' | 'black';
  /** fileId → contentRevision (+ optional activation stamp). */
  files: readonly {
    fileId: string;
    contentRevision: number;
    activationStamp?: string | number | null;
  }[];
};

export function repertoireFingerprint(input: RepertoireFingerprintInput): string {
  const files = [...input.files]
    .map(
      (f) =>
        `${f.fileId}:${f.contentRevision}:${f.activationStamp ?? ''}`,
    )
    .sort()
    .join('|');
  return [
    input.accountId ?? 'local',
    input.gameId,
    input.gameFingerprint,
    String(input.gameUpdatedAt ?? 0),
    input.userSide,
    files,
  ].join('::');
}

/** @deprecated Prefer repertoireFingerprint(RepertoireFingerprintInput). */
export function repertoireFingerprintFromLines(
  lines: readonly { fileId: string; pathId: string; contentRevision?: number }[],
): string {
  return [...lines]
    .map((l) => `${l.fileId}:${l.pathId}:${l.contentRevision ?? 0}`)
    .sort()
    .join('|');
}

function cacheKey(gameId: string, userSide: 'white' | 'black', accountId?: string | null): string {
  return `${accountId ?? 'local'}:${gameId}:${userSide}`;
}

function trimCache(): void {
  while (cache.size > MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest == null) break;
    cache.delete(oldest);
  }
}

export function getCachedGameRepertoireReport(
  gameId: string,
  userSide: 'white' | 'black',
  fingerprint: string,
  accountId?: string | null,
): GameRepertoireReport | null {
  const key = cacheKey(gameId, userSide, accountId);
  const hit = cache.get(key);
  if (!hit) return null;
  if (!privateCacheMatches(hit.scope) || hit.fingerprint !== fingerprint) {
    cache.delete(key);
    return null;
  }
  // LRU touch
  cache.delete(key);
  cache.set(key, hit);
  return hit.report;
}

export function setCachedGameRepertoireReport(
  gameId: string,
  userSide: 'white' | 'black',
  fingerprint: string,
  report: GameRepertoireReport,
  accountId?: string | null,
): void {
  const key = cacheKey(gameId, userSide, accountId);
  cache.set(key, { report, fingerprint, scope: privateDataScope() });
  trimCache();
}

export function invalidateGameRepertoireReports(gameId?: string): void {
  if (!gameId) {
    cache.clear();
    return;
  }
  for (const key of [...cache.keys()]) {
    if (key.includes(`:${gameId}:`)) cache.delete(key);
  }
}

export function invalidateAllGameRepertoireReports(): void {
  cache.clear();
}

export function invalidateGameRepertoireReportsForAccount(accountId: string | null): void {
  const prefix = `${accountId ?? 'local'}:`;
  for (const key of [...cache.keys()]) {
    if (key.startsWith(prefix)) cache.delete(key);
  }
}

/** Test helper */
export function __gameRepertoireReportCacheSize(): number {
  return cache.size;
}
