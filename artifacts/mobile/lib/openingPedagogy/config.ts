/**
 * Product-locked pedagogical constants (PR #175 QCM).
 * Reuses the existing SRS independent gap constant without changing SRS behaviour.
 */
import { OPENING_SRS_INDEPENDENT_GAP_MS } from '../openingRevision/config.ts';

/** Q1=A / Q2=A — three independent RCA with ≥18h spacing. */
export const PEDAGOGY_INDEPENDENT_GAP_MS = OPENING_SRS_INDEPENDENT_GAP_MS;
export const PEDAGOGY_ACQUIRED_RCA_REQUIRED = 3;

/** Q3=A — among the last N exploitable presentations. */
export const PEDAGOGY_DIFFICULTY_WINDOW = 5;
export const PEDAGOGY_DIFFICULTY_MIN_HARD = 2;

/** Q4=A — one independent RCA reconsolidates. */
export const PEDAGOGY_RECONSOLIDATE_RCA_REQUIRED = 1;

/**
 * After reconsolidation, ignore difficult presentations that ended at or before
 * this watermark when evaluating a new consolidate transition (anti-oscillation).
 */
export type PedagogySurveillance = {
  /** ISO time of the reconsolidating RCA; difficulties at/before this are ignored. */
  ignoreDifficultAtOrBeforeIso: string | null;
};
