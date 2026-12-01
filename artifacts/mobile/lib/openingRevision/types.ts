import type { OpeningExerciseModeId, OpeningTrainingSide } from '../openingStats/types.ts';
import type { OpeningRevisionSelectionStrategyId } from './config.ts';

export type OpeningLineOutcomeKind =
  | 'perfect'
  | 'autonomous-with-errors'
  | 'assisted'
  | 'revealed'
  | 'incomplete'
  | 'empty'
  | 'insufficient-data';

export type OpeningMasteryStatus =
  | 'new'
  | 'fragile'
  | 'learning'
  | 'mastered'
  | 'due';

export type OpeningSelectionReason =
  | 'new-line'
  | 'due'
  | 'overdue'
  | 'frequent-errors'
  | 'recent-reveal'
  | 'fragile'
  | 'manual'
  | 'random'
  | 'near-due'
  | 'fallback';

/** Adaptive mastery state for one line × mode × contentRevision. */
export type OpeningAdaptiveMasteryState = {
  fileId: string;
  pathId: string;
  contentRevision: number;
  exerciseMode: OpeningExerciseModeId;
  trainingSide: OpeningTrainingSide | null;
  /** 0–100 current estimate; null when never evaluated. */
  scorePercent: number | null;
  status: OpeningMasteryStatus;
  /** Ladder index into OPENING_SRS_INTERVAL_DAYS (0-based); -1 if never independent success. */
  intervalIndex: number;
  intervalDays: number | null;
  nextDueAtIso: string | null;
  lastReviewedAtIso: string | null;
  /** Last perfect outcome that advanced (or started) the ladder. */
  lastIndependentSuccessAtIso: string | null;
  independentSuccessCount: number;
  consecutiveIndependentPerfect: number;
  outcomeHistory: OpeningLineOutcomeKind[];
  selectionHint: OpeningSelectionReason | null;
  algorithmVersion: number;
};

export type OpeningRevisionCandidate = {
  fileId: string;
  pathId: string;
  folderId: string;
  side: OpeningTrainingSide;
  contentRevision: number;
  displayName: string;
  pathSans: string[];
  state: OpeningAdaptiveMasteryState;
};

export type OpeningSessionPlanItem = {
  candidate: OpeningRevisionCandidate;
  reason: OpeningSelectionReason;
};

export type OpeningSessionPlan = {
  strategy: OpeningRevisionSelectionStrategyId;
  exerciseMode: OpeningExerciseModeId;
  items: OpeningSessionPlanItem[];
  requestedCount: number;
  availableCount: number;
  notes: string[];
};
