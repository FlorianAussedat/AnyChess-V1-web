import type { OpeningExerciseModeId } from '../openingStats/types.ts';
import type { OpeningRevisionCandidate, OpeningSessionPlan } from '../openingRevision/types.ts';
import type { TrainingReasonPayload } from './reasonCodes.ts';

export type TrainingScopeFilter = {
  /** all | white | black */
  side: 'all' | 'white' | 'black';
  /**
   * Root folder family (inclusive of all descendants).
   * Null/undefined = whole side / repertoire.
   */
  folderId?: string | null;
};

/**
 * Exclusive primary buckets for the “programme du jour” headline counters.
 * A line is counted in at most one exclusive bucket (priority order below).
 * Overlap indicators may still list the same line under secondary tags.
 *
 * Exclusive priority: overdue → dueToday → frequentErrors → fragile → neverEvaluated
 */
export type ProgrammeExclusiveCounts = {
  /** Due today or overdue (SRS due window). */
  toReview: number;
  /** Fragile / consolidate — exclusive of due. */
  toConsolidate: number;
  /** Frequent-error *lines* exclusive of due + fragile. */
  frequentErrors: number;
  /** Activated never evaluated (status new / null score). */
  toLearnActivated: number;
};

/** Overlapping indicators — may double-count vs exclusive; never sum with exclusive. */
export type ProgrammeOverlapIndicators = {
  overdue: number;
  /** Due later today (calendar day) or status due without prior calendar overdue. */
  dueToday: number;
  fragile: number;
  /** Distinct lines with ≥1 current frequent-error position. */
  frequentErrorLines: number;
  /** Distinct problematic positions (line+ply) meeting the ≥3 presentations threshold. */
  frequentErrorPositions: number;
  neverEvaluated: number;
  consolidatePedagogy: number;
  /** Lines with no nextDueAtIso (not scheduled). */
  withoutDue: number;
};

export type TrainingRecommendation = {
  fileId: string;
  pathId: string;
  folderId: string;
  side: 'white' | 'black';
  displayName: string;
  /** Folder / variant label for subtitle (never expected SAN). */
  subtitle: string;
  reason: TrainingReasonPayload;
  /** Engine selection reason that produced this pick. */
  selectionReason: string;
  nextDueAtIso: string | null;
  contentRevision: number;
  pathSans: string[];
  candidate: OpeningRevisionCandidate;
};

export type DueScheduleDay = {
  /** Local calendar day key YYYY-MM-DD */
  dayKey: string;
  /** 0 = today … 6 */
  offset: number;
  count: number;
  /** Line keys fileId:pathId due that day (unique). */
  lineKeys: string[];
  /**
   * For offset 0 only: lines whose due calendar day is strictly before today
   * (overdue). Included in today's workload bar when present.
   */
  overdueCount?: number;
  overdueLineKeys?: string[];
  /** Lines due later today (after now) on the local calendar day. */
  laterTodayCount?: number;
};

export type LearningSuggestionKind =
  | 'recent-folder'
  | 'started-unacquired'
  | 'unworked-in-folder'
  | 'known-not-activated';

export type LearningSuggestion = {
  kind: LearningSuggestionKind;
  /** Empty when kind === recent-folder (open the folder, not a file). */
  fileId: string;
  pathId?: string;
  folderId: string;
  displayName: string;
  subtitle: string;
};

export type IntelligentTrainingProgramme = {
  scope: TrainingScopeFilter;
  /** Mode whose SRS states drive counters / plan / recommendations. */
  exerciseMode: OpeningExerciseModeId;
  nowMs: number;
  exclusive: ProgrammeExclusiveCounts;
  overlap: ProgrammeOverlapIndicators;
  recommendations: TrainingRecommendation[];
  schedule: DueScheduleDay[];
  learning: LearningSuggestion[];
  /** Soft intelligent plan used for launch (free length) — same engine as launch. */
  plan: OpeningSessionPlan;
  notes: string[];
  emptyPool: boolean;
  noActivation: boolean;
  noDue: boolean;
  insufficientStats: boolean;
  /**
   * Distinguishes a data-access / migration failure from a truly empty pool.
   * When set, the UI must not pretend the repertoire is empty.
   */
  loadError?: string | null;
};

/** Dashboard launch modes exposed by Mon entraînement. */
export type TrainingLaunchMode = 'play' | 'recite-line';
