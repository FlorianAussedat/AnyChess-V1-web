/**
 * Lot 03 — per-line review activation (eligibility), independent of knowledge.
 *
 * Knowledge / SRS stay in pedagogy + adaptive mastery. This document only
 * records whether the user opted a training path into automatic revision.
 */
import { openingLineKey } from './openingMastery.ts';

export const OPENING_REVIEW_LINE_ACTIVATION_VERSION = 1 as const;

export type OpeningReviewLineActivationEntry = {
  activated: boolean;
  updatedAt: string;
};

export type OpeningReviewLineActivationSnapshot = {
  version: typeof OPENING_REVIEW_LINE_ACTIVATION_VERSION;
  /**
   * When set, missing line keys mean **not** activated (opt-in).
   * When missing, legacy behaviour: every path of a review-enabled file is
   * treated as activated until `migrateLegacyReviewActivation` runs.
   */
  migratedAt?: string;
  lines: Record<string, OpeningReviewLineActivationEntry>;
  /** Tombstones for line keys (sync prep). */
  syncDeletedIds?: string[];
};

export type FolderActivationTriState = 'none' | 'partial' | 'all';

export type FolderActivationCounts = {
  totalLines: number;
  activatedLines: number;
  inactiveLines: number;
  triState: FolderActivationTriState;
};

export function emptyOpeningReviewLineActivation(): OpeningReviewLineActivationSnapshot {
  return { version: OPENING_REVIEW_LINE_ACTIVATION_VERSION, lines: {} };
}

export function validateOpeningReviewLineActivation(
  raw: unknown,
): OpeningReviewLineActivationSnapshot | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  if (row.version !== OPENING_REVIEW_LINE_ACTIVATION_VERSION) return null;
  if (!row.lines || typeof row.lines !== 'object' || Array.isArray(row.lines)) return null;
  const lines: Record<string, OpeningReviewLineActivationEntry> = {};
  for (const [key, value] of Object.entries(row.lines as Record<string, unknown>)) {
    if (!key || !value || typeof value !== 'object' || Array.isArray(value)) continue;
    const entry = value as Record<string, unknown>;
    if (typeof entry.activated !== 'boolean') continue;
    if (typeof entry.updatedAt !== 'string' || !entry.updatedAt) continue;
    lines[key] = { activated: entry.activated, updatedAt: entry.updatedAt };
  }
  const deleted = Array.isArray(row.syncDeletedIds)
    ? row.syncDeletedIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
    : undefined;
  return {
    version: OPENING_REVIEW_LINE_ACTIVATION_VERSION,
    migratedAt: typeof row.migratedAt === 'string' ? row.migratedAt : undefined,
    lines,
    ...(deleted?.length ? { syncDeletedIds: deleted } : {}),
  };
}

/** True once the opt-in migration has been applied. */
export function isReviewActivationMigrated(
  snap: OpeningReviewLineActivationSnapshot | null | undefined,
): boolean {
  return Boolean(snap?.migratedAt);
}

/**
 * Pool / UI readiness: snapshot must be loaded **and** migrated.
 * Null / unloaded / pre-migration → not ready (never treat as “all lines on”).
 */
export function isReviewActivationReady(
  snap: OpeningReviewLineActivationSnapshot | null | undefined,
): boolean {
  return snap != null && isReviewActivationMigrated(snap);
}

/**
 * Explicit per-line activation flag (lot 03 SoT after migration).
 *
 * Returns **false** when the snapshot is missing or not yet migrated so cold
 * callers cannot silently rebuild the legacy full pool. Migration seeding uses
 * folder/file `enabled` gates separately — not this helper.
 */
export function isLineActivatedForReview(
  snap: OpeningReviewLineActivationSnapshot | null | undefined,
  fileId: string,
  pathId: string,
): boolean {
  if (!isReviewActivationReady(snap)) return false;
  const key = openingLineKey(fileId, pathId);
  return snap!.lines[key]?.activated === true;
}

export function activationTriState(
  activated: number,
  total: number,
): FolderActivationTriState {
  if (total <= 0 || activated <= 0) return 'none';
  if (activated >= total) return 'all';
  return 'partial';
}

export function folderActivationCounts(
  totalLines: number,
  activatedLines: number,
): FolderActivationCounts {
  const total = Math.max(0, totalLines);
  const activated = Math.max(0, Math.min(activatedLines, total));
  return {
    totalLines: total,
    activatedLines: activated,
    inactiveLines: total - activated,
    triState: activationTriState(activated, total),
  };
}

/**
 * Exclusive partition for a circular legend (lot 03 mock).
 * Knowledge × activation — mutually exclusive buckets.
 */
export type LearningPartitionId =
  | 'toDiscover'
  | 'inLearning'
  | 'knownInactive'
  | 'activatedReview';

export type LearningPartitionCounts = Record<LearningPartitionId, number> & {
  total: number;
};

export type LearningPartitionInputLine = {
  activated: boolean;
  /** Pedagogical knowledge bucket (not UI copy “maîtrise”). */
  knowledge: 'unworked' | 'learning' | 'acquired' | 'consolidate';
};

/**
 * Partition rules (exclusive):
 * - activatedReview: activated in revision (any knowledge)
 * - knownInactive: acquired|consolidate and not activated
 * - inLearning: learning and not activated
 * - toDiscover: unworked and not activated
 */
export function learningPartitionCounts(
  lines: readonly LearningPartitionInputLine[],
): LearningPartitionCounts {
  const out: LearningPartitionCounts = {
    toDiscover: 0,
    inLearning: 0,
    knownInactive: 0,
    activatedReview: 0,
    total: lines.length,
  };
  for (const line of lines) {
    if (line.activated) {
      out.activatedReview += 1;
      continue;
    }
    if (line.knowledge === 'learning') {
      out.inLearning += 1;
      continue;
    }
    if (line.knowledge === 'acquired' || line.knowledge === 'consolidate') {
      out.knownInactive += 1;
      continue;
    }
    out.toDiscover += 1;
  }
  return out;
}

export function lineActivationTombstone(fileId: string, pathId: string): string {
  return `line:${openingLineKey(fileId, pathId)}`;
}

/**
 * How many training paths would newly become activated (for collective confirms).
 */
export function countLinesNeedingActivation(
  files: readonly { id: string; pgnText: string }[],
  snap: OpeningReviewLineActivationSnapshot | null | undefined,
  pathsForPgn: (pgnText: string) => readonly { id: string }[],
): number {
  let count = 0;
  for (const file of files) {
    for (const path of pathsForPgn(file.pgnText)) {
      if (!isLineActivatedForReview(snap, file.id, path.id)) count += 1;
    }
  }
  return count;
}
