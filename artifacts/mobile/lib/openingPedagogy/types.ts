/**
 * Pedagogical mastery projection for openings (0.0.8).
 * Exclusive learning states — distinct from SRS score and period performance rates.
 */

export type PedagogicalStateId =
  | 'unworked'
  | 'learning'
  | 'acquired'
  | 'consolidate';

export type PedagogicalPresentationKind =
  | 'rca'
  | 'difficult'
  | 'neutral'
  | 'ignored';

/** One chronologically ordered presentation of a single line. */
export type PedagogicalPresentation = {
  sessionId: string;
  atIso: string;
  atMs: number;
  kind: PedagogicalPresentationKind;
  /** True when this RCA counts toward independent acquisition (gap + post-assist rules). */
  countsAsIndependentRca: boolean;
  /** Outcome signals for diagnostics / UI. */
  revealed: boolean;
  assisted: boolean;
  wrongLegal: boolean;
  completed: boolean;
  voluntaryInterrupt: boolean;
  insufficientData: boolean;
};

export type PedagogicalLineState = {
  fileId: string;
  pathId: string;
  contentRevision: number;
  state: PedagogicalStateId;
  /** Independent RCA credits currently counting toward acquisition / reconsolidation. */
  independentRcaCount: number;
  /** True once the line has ever been Acquired under this contentRevision. */
  everAcquired: boolean;
  /** Presentations considered (exploitable), newest last. */
  presentations: PedagogicalPresentation[];
  /** Limited historical Learning binary without ledger RCA evidence. */
  limitedHistoricalData: boolean;
  /** Human-readable progression hint key payload. */
  independentRcaNeeded: number;
};

export type PedagogicalStateCounts = {
  unworked: number;
  learning: number;
  acquired: number;
  consolidate: number;
  total: number;
};
