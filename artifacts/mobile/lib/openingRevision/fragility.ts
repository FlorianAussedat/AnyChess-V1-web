/**
 * Normalized fragility scores for “frequent errors” selection.
 * Uses recent window proportions so long-worked lines are not auto-ranked
 * higher solely due to absolute historical attempt volume.
 */
import type { OpeningMoveAttemptEvent, OpeningExerciseModeId } from '../openingStats/types.ts';
import { SHARED_OPENING_SOURCE_MODES } from './reconstruct.ts';
import { openingStatsLineKey } from '../openingStats/identity.ts';
import { isTechnicalOutcome } from '../openingStats/rates.ts';

export function computeFragilityScores(
  events: readonly OpeningMoveAttemptEvent[],
  exerciseMode: OpeningExerciseModeId | 'shared',
  nowMs: number,
  windowMs = 30 * 86_400_000,
): Map<string, number> {
  const since = nowMs - windowMs;
  type Acc = { asked: number; wrong: number; revealed: number; hints: number };
  const map = new Map<string, Acc>();
  for (const e of events) {
    if (exerciseMode === 'shared'
      ? !SHARED_OPENING_SOURCE_MODES.some((mode) => mode === e.exerciseMode)
      : e.exerciseMode !== exerciseMode) continue;
    if (e.atMs < since) continue;
    if (isTechnicalOutcome(e.outcome)) continue;
    const key = openingStatsLineKey(e.line.fileId, e.line.pathId);
    const row = map.get(key) ?? { asked: 0, wrong: 0, revealed: 0, hints: 0 };
    row.asked += 1;
    if (e.outcome === 'wrong-legal') row.wrong += 1;
    if (e.revealed) row.revealed += 1;
    if (e.hintUsed) row.hints += 1;
    map.set(key, row);
  }
  const out = new Map<string, number>();
  for (const [key, row] of map) {
    if (row.asked <= 0) continue;
    // Proportion-based; small samples get a mild Bayesian prior toward 0.
    const asked = row.asked + 2;
    const bad = row.wrong + row.revealed + 0.5 * row.hints;
    out.set(key, bad / asked);
  }
  return out;
}
