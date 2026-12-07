/**
 * Lot 08 — pedagogical navigation contracts from a repertoire report.
 * Does not mutate SRS / activation / training stats.
 */
import type { Href } from 'expo-router';
import { buildAnalyzerHref } from '../gameLibrary/openPgnInAnalyzer.ts';
import { openingStatsLineKey } from '../openingStats/identity.ts';
import type { GameRepertoireMatchedLine, GameRepertoireReport } from './types.ts';

/** Reader node id after 1-based ply N for imported flat games (`n1`, `n2`, …). */
export function readerNodeIdAfterPly(ply: number): string | undefined {
  if (!Number.isFinite(ply) || ply < 1) return undefined;
  return `n${Math.floor(ply)}`;
}

/** Node at position before ply N (start if N <= 1). */
export function readerNodeIdBeforePly(ply: number): string | undefined {
  if (!Number.isFinite(ply) || ply <= 1) return undefined;
  return `n${Math.floor(ply) - 1}`;
}

export function pickPrimaryDivergenceLine(
  report: GameRepertoireReport,
  preferredLineKey?: string | null,
): GameRepertoireMatchedLine | null {
  const pool =
    report.divergenceLines.length > 0
      ? report.divergenceLines
      : report.matchedLines;
  if (pool.length === 0) return null;
  if (preferredLineKey) {
    const hit = pool.find((l) => l.lineKey === preferredLineKey);
    if (hit) return hit;
  }
  return pool[0] ?? null;
}

export function hrefSeePgnAtMove(gameId: string, ply: number): Href {
  return buildAnalyzerHref(gameId, {
    tab: 'game',
    nodeId: readerNodeIdAfterPly(ply),
  }) as Href;
}

export function hrefAnalyzeBeforeDivergence(
  gameId: string,
  exitPly: number | null,
): Href {
  const nodeId =
    exitPly != null ? readerNodeIdBeforePly(exitPly) : undefined;
  return buildAnalyzerHref(gameId, {
    tab: 'analysis',
    nodeId,
  }) as Href;
}

export function hrefFolderSheet(folderId: string): Href {
  return `/openings/folder-sheet?folderId=${encodeURIComponent(folderId)}` as Href;
}

export function hrefCourseAtLine(
  line: GameRepertoireMatchedLine,
  divergencePlyIndex: number | null,
): Href {
  const ply =
    divergencePlyIndex != null && Number.isFinite(divergencePlyIndex)
      ? Math.max(0, Math.floor(divergencePlyIndex))
      : 0;
  return `/openings/study?fileId=${encodeURIComponent(line.fileId)}&pathId=${encodeURIComponent(line.pathId)}&ply=${ply}` as Href;
}

export function hrefOpeningsTree(): Href {
  return '/openings/tree' as Href;
}

export type RetrainMode = 'study' | 'review';

/**
 * Retrain from line start (0.0.8). Prefer study when the line is not review-activated.
 */
export function resolveRetrainMode(line: GameRepertoireMatchedLine): RetrainMode {
  return line.reviewEligible === true ? 'review' : 'study';
}

export function lineKeyOfMatched(line: GameRepertoireMatchedLine): string {
  return line.lineKey || openingStatsLineKey(line.fileId, line.pathId);
}
