/**
 * Review-line draws from the admissible pool.
 *
 * Historical behaviour was a flat uniform draw among every training path
 * (1/N). That over-represented branch-dense families (e.g. Maróczy). Default
 * draws now use family-balanced sampling (equal weight per folder/family,
 * then uniform inside the family), with soft immediate-repeat avoidance.
 *
 * Identical move sequences inside one PGN still collapse to one line; the
 * same sequence stored in two files stays two lines. Mastery / priority never
 * change the odds in random mode.
 */
import type { ContinueLinePath } from '../continueLine/types.ts';
import { isFileEnabledForReview } from './reviewActivation.ts';
import { hasAssignedRepertoireSide } from './folderSide.ts';
import type { RepertoireFolder, StoredPgnFile } from './storage/types.ts';
import type { RepertoireSide } from './storage/types.ts';
import { pgnFileDisplayName } from './storage/types.ts';
import {
  setEphemeralOpeningSession,
  type EphemeralOpeningSession,
} from './ephemeralOpeningSession.ts';
import { reviewLineDisplayName } from './reviewLineName.ts';
import { pickFamilyBalancedLine } from '../openingRevision/familyBalance.ts';
import { cachedTrainingPathsForPgn } from './trainingPathsCache.ts';
import {
  isLineActivatedForReview,
  isReviewActivationReady,
  type OpeningReviewLineActivationSnapshot,
} from './openingReviewLineActivation.ts';

export type ReviewPoolEntry = {
  file: StoredPgnFile;
  folder: RepertoireFolder;
  side: RepertoireSide;
  paths: ContinueLinePath[];
};

export type ReviewLinePick = {
  file: StoredPgnFile;
  folder: RepertoireFolder;
  side: RepertoireSide;
  path: ContinueLinePath;
};

export type ListReviewPoolOptions = {
  /**
   * Lot 03 line-activation snapshot.
   * - `undefined` (omitted): legacy tests — all paths of review-enabled files.
   * - `null` / not migrated: **empty pool** (cold start / failed load — never
   *   silently restore the pre-lot-03 full pool).
   * - migrated: folder/file `enabled` gates **and** per-line activation (SoT).
   */
  activation?: OpeningReviewLineActivationSnapshot | null;
};

/**
 * Effective automatic-review eligibility after lot 03:
 * parse + folder side + folder/file enabled gates + per-line activation.
 * Individual activation must call `ensureReviewGatesForFile` so gates lift
 * without activating sibling lines.
 */
export function listReviewPoolEntries(
  folders: readonly RepertoireFolder[],
  files: readonly StoredPgnFile[],
  options?: ListReviewPoolOptions,
): ReviewPoolEntry[] {
  const byFolder = new Map(folders.map((f) => [f.id, f]));
  const activation = options?.activation;
  const enforceLineActivation = activation !== undefined;
  if (enforceLineActivation && !isReviewActivationReady(activation)) {
    return [];
  }
  const out: ReviewPoolEntry[] = [];
  for (const file of files) {
    const folder = byFolder.get(file.folderId);
    if (!folder || !hasAssignedRepertoireSide(folder.side)) continue;
    if (!isFileEnabledForReview(folder, file)) continue;
    // Reuse trainingPaths cache — revision pool is rebuilt on every hub → review entry.
    let paths = cachedTrainingPathsForPgn(file.pgnText);
    if (enforceLineActivation) {
      paths = paths.filter((p) =>
        isLineActivatedForReview(activation, file.id, p.id),
      );
    }
    if (paths.length === 0) continue;
    out.push({ file, folder, side: folder.side, paths });
  }
  return out;
}

export function countReviewLines(entries: readonly ReviewPoolEntry[]): number {
  return entries.reduce((sum, e) => sum + e.paths.length, 0);
}

export type PickReviewLineOptions = {
  rng?: () => number;
  /** Session color. Omit on the first draw so every active side is eligible. */
  side?: RepertoireSide;
  /** Soft-avoid recent file ids (family diversity still primary). */
  recentFileIds?: string[];
  /** Soft-avoid recent path keys (`fileId:pathId`). */
  recentPathIds?: string[];
  /**
   * When true, restore the historical flat 1/N draw (tests / diagnostics).
   * Product random mode leaves this unset / false.
   */
  uniformFlat?: boolean;
};

/** Index into a flat line list. `rng` of 0 picks the first, just under 1 the last. */
export function uniformLineIndex(length: number, rng: () => number): number {
  if (length <= 0) return 0;
  const sample = rng();
  const unit = Number.isFinite(sample) ? sample : 0;
  return Math.min(length - 1, Math.max(0, Math.floor(unit * length)));
}

export function eligibleReviewLines(
  entries: readonly ReviewPoolEntry[],
  options: PickReviewLineOptions = {},
): ReviewLinePick[] {
  const lines = flattenReviewLines(entries);
  if (!options.side) return lines;
  return lines.filter((line) => line.side === options.side);
}

export function flattenReviewLines(entries: readonly ReviewPoolEntry[]): ReviewLinePick[] {
  const out: ReviewLinePick[] = [];
  for (const entry of entries) {
    for (const path of entry.paths) {
      out.push({
        file: entry.file,
        folder: entry.folder,
        side: entry.side,
        path,
      });
    }
  }
  return out;
}

/**
 * Family-balanced draw among every line in the pool (default).
 * Does not filter by mastery or priority. Soft-avoids the most recent path.
 */
export function pickReviewLine(
  entries: readonly ReviewPoolEntry[],
  options: PickReviewLineOptions = {},
): ReviewLinePick | null {
  const pool = eligibleReviewLines(entries, options);
  if (pool.length === 0) return null;
  const rng = options.rng ?? Math.random;
  if (options.uniformFlat) {
    return pool[uniformLineIndex(pool.length, rng)] ?? null;
  }
  const refs = pool.map((line) => ({
    key: `${line.file.id}:${line.path.id}`,
    familyId: line.folder.id || line.file.folderId || line.file.id,
    line,
  }));
  const picked = pickFamilyBalancedLine(refs, {
    rng,
    recentKeys: options.recentPathIds,
    avoidRecent: 1,
  });
  return picked?.line ?? null;
}

const recentFileIds: string[] = [];
const recentPathIds: string[] = [];

export function rememberReviewPick(fileId: string, pathScopedId: string): void {
  recentFileIds.unshift(fileId);
  if (recentFileIds.length > 24) recentFileIds.length = 24;
  recentPathIds.unshift(pathScopedId);
  if (recentPathIds.length > 48) recentPathIds.length = 48;
}

export function resetReviewPickMemory(): void {
  recentFileIds.length = 0;
  recentPathIds.length = 0;
}

export function pickReviewLineFromMemory(
  entries: readonly ReviewPoolEntry[],
  rng?: () => number,
  side?: RepertoireSide,
): ReviewLinePick | null {
  const pick = pickReviewLine(entries, {
    rng,
    side,
    recentFileIds,
    recentPathIds,
  });
  if (pick) rememberReviewPick(pick.file.id, `${pick.file.id}:${pick.path.id}`);
  return pick;
}

export function reviewPickToSession(
  pick: ReviewLinePick,
  origin: EphemeralOpeningSession['origin'],
): EphemeralOpeningSession {
  return {
    fileId: pick.file.id,
    folderId: pick.folder.id,
    pathSans: pick.path.sans,
    pathId: pick.path.id,
    sourcePgn: pick.file.pgnText,
    displayName: pgnFileDisplayName(pick.file),
    lineName: reviewLineDisplayName({
      pathLabel: pick.path.sourceLabel,
      fileDisplayName: pgnFileDisplayName(pick.file),
    }),
    side: pick.side,
    origin,
  };
}

export function applyReviewPick(
  pick: ReviewLinePick,
  origin: EphemeralOpeningSession['origin'],
): EphemeralOpeningSession {
  const session = reviewPickToSession(pick, origin);
  setEphemeralOpeningSession(session);
  return session;
}
