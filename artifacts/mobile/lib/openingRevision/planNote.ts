/**
 * Maps session plan metadata to UI message keys (presentation only).
 */
import type { OpeningSessionPlan } from './types.ts';

export type RevisionPlanMessageKey =
  | 'openings.revisionAllNew'
  | 'openings.revisionManualEmpty'
  | 'openings.revisionNoLines'
  | 'openings.revisionNoneDue'
  | 'openings.revisionPlanReady';

export function revisionPlanMessageKey(
  plan: Pick<OpeningSessionPlan, 'notes' | 'items'>,
): RevisionPlanMessageKey {
  if (plan.notes.includes('all-new')) {
    return 'openings.revisionAllNew';
  }
  if (plan.notes.includes('manual-empty')) {
    return 'openings.revisionManualEmpty';
  }
  if (plan.notes.includes('empty-pool') || plan.items.length === 0) {
    return 'openings.revisionNoLines';
  }
  if (plan.notes.includes('no-due')) {
    return 'openings.revisionNoneDue';
  }
  return 'openings.revisionPlanReady';
}
