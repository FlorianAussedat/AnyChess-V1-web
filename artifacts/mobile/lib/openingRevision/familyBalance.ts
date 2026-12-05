/**
 * Family-balanced random sampling for openings revision.
 *
 * Root cause of Maróczy over-representation: flat uniform-per-line draws give
 * every training path equal weight, so branch-dense families dominate.
 *
 * Fix: two-stage draw —
 *   1) pick a family (folderId by default) with equal weight among families
 *      that still have eligible lines after recent-avoidance;
 *   2) pick a line uniformly inside that family.
 *
 * Immediate-repeat protection: exclude the last drawn line key when alternatives
 * exist. Single-family / single-line repertoires degrade gracefully.
 */

export type FamilyLineRef = {
  key: string;
  familyId: string;
};

export type FamilyBalanceOptions = {
  rng?: () => number;
  /** Newest-first keys to avoid for immediate repeats. */
  recentKeys?: readonly string[];
  /** How many recent keys to soft-avoid (still used if pool would empty). */
  avoidRecent?: number;
};

function shuffleInPlace<T>(items: T[], rng: () => number): void {
  for (let i = items.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [items[i], items[j]] = [items[j]!, items[i]!];
  }
}

export function groupLinesByFamily<T extends FamilyLineRef>(
  lines: readonly T[],
): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const line of lines) {
    const list = map.get(line.familyId);
    if (list) list.push(line);
    else map.set(line.familyId, [line]);
  }
  return map;
}

/**
 * Soft-filter recent keys; if everything would be excluded, keep the full pool.
 */
export function applyRecentAvoidance<T extends FamilyLineRef>(
  lines: readonly T[],
  recentKeys: readonly string[],
  avoidRecent: number,
): T[] {
  if (lines.length <= 1 || recentKeys.length === 0 || avoidRecent <= 0) {
    return [...lines];
  }
  const blocked = new Set(recentKeys.slice(0, avoidRecent));
  const filtered = lines.filter((l) => !blocked.has(l.key));
  return filtered.length > 0 ? filtered : [...lines];
}

/**
 * Equal weight per family, then uniform inside the family.
 */
export function pickFamilyBalancedLine<T extends FamilyLineRef>(
  lines: readonly T[],
  options: FamilyBalanceOptions = {},
): T | null {
  if (lines.length === 0) return null;
  const rng = options.rng ?? Math.random;
  const avoidRecent = options.avoidRecent ?? 1;
  const pool = applyRecentAvoidance(lines, options.recentKeys ?? [], avoidRecent);
  if (pool.length === 1) return pool[0]!;

  const byFamily = groupLinesByFamily(pool);
  const familyIds = [...byFamily.keys()];
  shuffleInPlace(familyIds, rng);
  // Deterministic index from rng after shuffle keeps tests controllable.
  const familyId = familyIds[Math.floor(rng() * familyIds.length)] ?? familyIds[0]!;
  const familyLines = byFamily.get(familyId) ?? pool;
  const idx = Math.min(
    familyLines.length - 1,
    Math.max(0, Math.floor(rng() * familyLines.length)),
  );
  return familyLines[idx] ?? null;
}

/**
 * Build an ordered random session plan with family diversity:
 * round-robin across families (shuffled), then residual lines.
 * Protects against immediate consecutive repeats of the same key.
 */
export function buildFamilyBalancedOrder<T extends FamilyLineRef>(
  lines: readonly T[],
  options: FamilyBalanceOptions = {},
): T[] {
  if (lines.length === 0) return [];
  const rng = options.rng ?? Math.random;
  const byFamily = groupLinesByFamily(lines);
  const familyIds = [...byFamily.keys()];
  shuffleInPlace(familyIds, rng);
  for (const id of familyIds) {
    const bucket = byFamily.get(id);
    if (bucket) shuffleInPlace(bucket, rng);
  }

  const out: T[] = [];
  let progress = true;
  while (progress) {
    progress = false;
    for (const id of familyIds) {
      const bucket = byFamily.get(id);
      if (!bucket || bucket.length === 0) continue;
      const next = bucket.shift()!;
      // Soft consecutive-repeat guard across families.
      if (out.length > 0 && out[out.length - 1]!.key === next.key && bucket.length > 0) {
        const swap = bucket.shift()!;
        bucket.push(next);
        out.push(swap);
      } else {
        out.push(next);
      }
      progress = true;
    }
  }
  return out;
}

/** Diversity metric for tests: unique families / picks in a sequence. */
export function familyDiversityRatio(keysFamily: readonly string[]): number {
  if (keysFamily.length === 0) return 0;
  return new Set(keysFamily).size / keysFamily.length;
}
