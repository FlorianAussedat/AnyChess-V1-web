/**
 * Pick another training path from the same course file.
 *
 * Fixes the “ligne suivante” bug that kept replaying the same parked path
 * when an exercise was launched from study without rotating variants.
 */
import type { ContinueLinePath } from '../continueLine/types.ts';
import { pickBalanced } from '../continueLine/RepertoireBranchSelector.ts';

export function listOtherStudyVariants(
  paths: readonly ContinueLinePath[],
  currentPathId: string | null | undefined,
): ContinueLinePath[] {
  if (!currentPathId) return [...paths];
  return paths.filter((p) => p.id !== currentPathId);
}

/**
 * Prefer an unseen sibling variant; fall back to null when the course has
 * only one line (caller must hide “Tester une autre variante”).
 */
export function pickOtherStudyVariant(
  paths: readonly ContinueLinePath[],
  currentPathId: string | null | undefined,
  options: {
    recentPathIds?: readonly string[];
    rng?: () => number;
  } = {},
): ContinueLinePath | null {
  const others = listOtherStudyVariants(paths, currentPathId);
  if (others.length === 0) return null;
  return pickBalanced(
    others,
    (p) => p.id,
    [...(options.recentPathIds ?? [])],
    options.rng ?? Math.random,
  );
}

export function hasOtherStudyVariant(
  paths: readonly ContinueLinePath[],
  currentPathId: string | null | undefined,
): boolean {
  return listOtherStudyVariants(paths, currentPathId).length > 0;
}
