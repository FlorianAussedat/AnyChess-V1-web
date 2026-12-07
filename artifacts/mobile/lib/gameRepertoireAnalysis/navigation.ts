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

/**
 * Open the course on the selected variant's own anchor ply.
 * Prefers `line.divergencePlyIndex` (per-variant); optional report fallback
 * only when the line has no index of its own.
 */
export function hrefCourseAtLine(
  line: GameRepertoireMatchedLine,
  fallbackPlyIndex?: number | null,
): Href {
  const raw =
    line.divergencePlyIndex != null && Number.isFinite(line.divergencePlyIndex)
      ? line.divergencePlyIndex
      : fallbackPlyIndex != null && Number.isFinite(fallbackPlyIndex)
        ? fallbackPlyIndex
        : 0;
  const ply = Math.max(0, Math.floor(raw));
  return `/openings/study?fileId=${encodeURIComponent(line.fileId)}&pathId=${encodeURIComponent(line.pathId)}&ply=${ply}` as Href;
}

/** Resolve course ply for tests / callers when no divergence exists. */
export function coursePlyForLine(
  line: GameRepertoireMatchedLine,
  fallbackPlyIndex?: number | null,
): number {
  if (line.divergencePlyIndex != null && Number.isFinite(line.divergencePlyIndex)) {
    return Math.max(0, Math.floor(line.divergencePlyIndex));
  }
  if (fallbackPlyIndex != null && Number.isFinite(fallbackPlyIndex)) {
    return Math.max(0, Math.floor(fallbackPlyIndex));
  }
  return 0;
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
