/**
 * Lot 03 / Lot 06 — effective review eligibility for a single line.
 * Matches the gates used by `listReviewPoolEntries` (folder+file enabled AND
 * per-line activation after migration). Never treats an unloaded / unmigrated
 * store as “all activated”.
 */
import type { RepertoireFolder, StoredPgnFile } from './storage/types.ts';
import { isFileEnabledForReview } from './reviewActivation.ts';
import {
  isLineActivatedForReview,
  isReviewActivationReady,
  type OpeningReviewLineActivationSnapshot,
} from './openingReviewLineActivation.ts';

export function isLineEffectivelyActivatedForReview(
  snap: OpeningReviewLineActivationSnapshot | null | undefined,
  folder: RepertoireFolder | null | undefined,
  file: StoredPgnFile | null | undefined,
  pathId: string,
): boolean {
  if (!folder || !file) return false;
  if (!isReviewActivationReady(snap)) return false;
  if (!isFileEnabledForReview(folder, file)) return false;
  return isLineActivatedForReview(snap, file.id, pathId);
}
