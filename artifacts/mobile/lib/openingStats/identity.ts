/**
 * Stable opening-line identity helpers for stats (chess content, not presentation).
 */
import { openingLineKey } from '../repertoire/openingMastery.ts';
import type { OpeningLineIdentity, OpeningTrainingSide } from './types.ts';

export function openingStatsLineKey(fileId: string, pathId: string): string {
  return openingLineKey(fileId, pathId);
}

export function buildOpeningLineIdentity(input: {
  fileId: string;
  pathId: string;
  contentRevision?: number | null;
  chessFingerprint?: string | null;
  side?: OpeningTrainingSide | null;
}): OpeningLineIdentity {
  return {
    fileId: input.fileId,
    pathId: input.pathId,
    contentRevision: Math.max(0, Math.floor(input.contentRevision ?? 0)),
    chessFingerprint: input.chessFingerprint?.trim() || null,
    side: input.side === 'white' || input.side === 'black' ? input.side : null,
  };
}

/**
 * Prefix aggregate key for PR08: shared start FEN + shared SAN prefix length.
 * Does NOT merge distinct lines' mastery — only groups for later tree views.
 */
export function openingPrefixAggregateKey(
  startFen: string,
  prefixSans: readonly string[],
): string {
  const fen = startFen.trim().split(/\s+/).slice(0, 4).join(' ');
  return `${fen}|${prefixSans.join(' ')}`;
}

export function newOpeningStatsId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function monthKeyFromIso(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    const now = new Date();
    return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  }
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}
