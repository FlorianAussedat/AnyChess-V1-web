/**
 * Opening intelligent revision / spaced repetition (0.0.8 PR06).
 *
 * Relationship to historical Review mastery (`OpeningMasteryStore`):
 * - Binary Review success/failure window remains for Learning PGN % chips.
 * - Adaptive mastery here is derived from openingStats ledger, keyed by mode.
 * - The two systems coexist; adaptive scores never overwrite Review history.
 *
 * Ledger (PR05) is SoT for performance; adaptive states are reconstructible.
 *
 * Session queue: planned length is the primary queue. Corrective requeues
 * (`requeueFailedOpeningLine`) append EXTRA items beyond the requested count
 * (bounded by OPENING_SESSION_MAX_RETRY_PER_LINE).
 */
export * from './config.ts';
export * from './types.ts';
export * from './clock.ts';
export * from './qualify.ts';
export * from './score.ts';
export * from './applyOutcome.ts';
export * from './reconstruct.ts';
export * from './select.ts';
export * from './fragility.ts';
export * from './sessionQueue.ts';
export * from './buildCandidates.ts';
export * from './aggregates.ts';
export * from './familyBalance.ts';
export * from './pickIntelligentLive.ts';
export { planOpeningRevisionSession } from './OpeningRevisionService.ts';
export { revisionPlanMessageKey, type RevisionPlanMessageKey } from './planNote.ts';
export {
  resolveNextReviewPick,
  resolveNextReviewPickLive,
  startQueuedOrRandomReview,
  filterEntriesBySessionScope,
  pickReviewLineRespectingSessionScope,
} from './pickNext.ts';
