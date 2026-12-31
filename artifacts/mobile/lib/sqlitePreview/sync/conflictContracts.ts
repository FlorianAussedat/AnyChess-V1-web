/**
 * Contracts for domains whose synchronisation belongs to later lots.
 * These rules are not a business validation of 05F, 05G or 05H.
 */

export type TrainingAttempt = { id: string; puzzleId: string; at: number };

/** 05G: union by attempt identity. Never replace a counter with a maximum. */
export function unionTrainingAttempts(local: readonly TrainingAttempt[], remote: readonly TrainingAttempt[]): TrainingAttempt[] {
  const seen = new Map<string, TrainingAttempt>();
  for (const row of [...local, ...remote]) {
    if (!seen.has(row.id)) seen.set(row.id, row);
  }
  return [...seen.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
}

export type PreferenceValue = string | number | boolean | null;

/** 05H: independent fields merge. The same field with two values stays a conflict. Wi-Fi stays local. */
export function mergePreferenceFields(
  base: Record<string, PreferenceValue>,
  local: Record<string, PreferenceValue>,
  remote: Record<string, PreferenceValue>,
): { merged: Record<string, PreferenceValue>; conflicts: string[] } {
  const keys = new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(remote)]);
  const merged: Record<string, PreferenceValue> = {};
  const conflicts: string[] = [];
  for (const key of keys) {
    if (key === 'syncOnWifiOnly') {
      merged[key] = local[key] ?? null;
      continue;
    }
    const b = base[key] ?? null;
    const l = local[key] ?? null;
    const r = remote[key] ?? null;
    if (l === r) merged[key] = l;
    else if (l === b) merged[key] = r;
    else if (r === b) merged[key] = l;
    else conflicts.push(key);
  }
  return { merged, conflicts };
}

/** 05F openings stay out of this lot. Concurrent PGN edits keep both texts. */
export const OPENINGS_CONFLICT_RULE = 'keep_both_unless_independent_fields' as const;
