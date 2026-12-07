/**
 * Lot 05 — structured, translatable recommendation reason codes.
 * Sourced from the real intelligent selection engine (OpeningSelectionReason)
 * plus a few programme-surface codes that never invent parallel ranking.
 *
 * Reasons must stay factual: never label a mere `fallback` fill as
 * “needs consolidation” unless fragility / assisted / FE evidence exists.
 */
import type { OpeningSelectionReason } from '../openingRevision/types.ts';

/** Stable codes for UI / tests / i18n (`openings.trainReason.*`). */
export type TrainingReasonCode =
  | 'due-today'
  | 'overdue-days'
  | 'near-due'
  | 'fragile'
  | 'frequent-errors'
  | 'recent-reveal'
  | 'recent-assisted'
  | 'consolidate'
  | 'activated-never-evaluated'
  | 'new-line'
  | 'manual'
  | 'no-due-consolidate'
  | 'fallback';

export type TrainingReasonPayload = {
  code: TrainingReasonCode;
  /** Days overdue when code === overdue-days (integer ≥ 1). */
  days?: number;
  /** Optional error count when code === frequent-errors. */
  errorCount?: number;
};

/** Map engine selection reason → display reason (without fabricating scores). */
export function reasonFromSelection(
  reason: OpeningSelectionReason,
  opts?: {
    daysOverdue?: number;
    recentAssisted?: boolean;
    recentReveal?: boolean;
    fragile?: boolean;
    errorCount?: number;
  },
): TrainingReasonPayload {
  switch (reason) {
    case 'overdue': {
      const days = Math.max(1, Math.round(opts?.daysOverdue ?? 1));
      return { code: 'overdue-days', days };
    }
    case 'due':
      return { code: 'due-today' };
    case 'near-due':
      return { code: 'near-due' };
    case 'fragile':
      return { code: 'fragile' };
    case 'frequent-errors':
      return { code: 'frequent-errors', errorCount: opts?.errorCount };
    case 'recent-reveal':
      return { code: 'recent-reveal' };
    case 'new-line':
      return { code: 'activated-never-evaluated' };
    case 'manual':
      return { code: 'manual' };
    case 'fallback':
      // Factual only — do not invent a consolidate need for a fill pick.
      if (opts?.errorCount && opts.errorCount > 0) {
        return { code: 'frequent-errors', errorCount: opts.errorCount };
      }
      if (opts?.fragile) return { code: 'fragile' };
      if (opts?.recentReveal) return { code: 'recent-reveal' };
      if (opts?.recentAssisted) return { code: 'recent-assisted' };
      return { code: 'fallback' };
    case 'random':
    default:
      return { code: 'fallback' };
  }
}

export function trainingReasonMessageKey(
  code: TrainingReasonCode,
): `openings.trainReason.${TrainingReasonCode}` {
  return `openings.trainReason.${code}`;
}
