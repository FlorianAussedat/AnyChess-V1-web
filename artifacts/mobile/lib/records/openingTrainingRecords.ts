/**
 * Opening-training records separated by comparable game mode.
 *
 * Play (with board) and Recite (blind) must never share a leaderboard cell.
 * Historical rows that cannot be attributed to a mode stay in `ambiguous`
 * without inventing a category.
 *
 * Presentation is left to Codex — this module only shapes comparable data.
 */
import type { OpeningExerciseModeId, OpeningTrainingSession } from '../openingStats/types.ts';

export type OpeningTrainingRecordMode = 'play' | 'recite-line';

export type OpeningTrainingRecordBucket = {
  mode: OpeningTrainingRecordMode | 'ambiguous';
  labelKey:
    | 'records.opening.play'
    | 'records.opening.recite'
    | 'records.opening.ambiguous';
  sessionCount: number;
  bestFirstTryRatePercent: number | null;
  bestPerfectStreak: number;
  /** Session ids contributing to this bucket (debug / deep-link). */
  sampleSessionIds: string[];
};

export type OpeningTrainingRecordsModel = {
  play: OpeningTrainingRecordBucket;
  recite: OpeningTrainingRecordBucket;
  ambiguous: OpeningTrainingRecordBucket;
};

function emptyBucket(
  mode: OpeningTrainingRecordBucket['mode'],
  labelKey: OpeningTrainingRecordBucket['labelKey'],
): OpeningTrainingRecordBucket {
  return {
    mode,
    labelKey,
    sessionCount: 0,
    bestFirstTryRatePercent: null,
    bestPerfectStreak: 0,
    sampleSessionIds: [],
  };
}

function firstTryRate(session: OpeningTrainingSession): number | null {
  if (session.expectedUserMoves <= 0) return null;
  return Math.round((100 * session.firstTryCorrect) / session.expectedUserMoves);
}

function isPerfect(session: OpeningTrainingSession): boolean {
  return (
    session.status === 'completed' &&
    session.wrongLegal === 0 &&
    session.revealedCount === 0 &&
    (session.hintsUsed ?? 0) === 0 &&
    session.fullSolutionRequested !== true
  );
}

function comparableMode(
  mode: OpeningExerciseModeId | null | undefined,
): OpeningTrainingRecordMode | 'ambiguous' {
  if (mode === 'play') return 'play';
  if (mode === 'recite-line') return 'recite-line';
  // Legacy `review` / study-time / learn cannot be forced into play vs recite.
  return 'ambiguous';
}

/**
 * Build mode-separated opening training record buckets from persisted sessions.
 * Does not invent modes for ambiguous history.
 */
export function buildOpeningTrainingRecords(
  sessions: readonly OpeningTrainingSession[],
): OpeningTrainingRecordsModel {
  const play = emptyBucket('play', 'records.opening.play');
  const recite = emptyBucket('recite-line', 'records.opening.recite');
  const ambiguous = emptyBucket('ambiguous', 'records.opening.ambiguous');

  let playStreak = 0;
  let reciteStreak = 0;

  const ordered = [...sessions].sort((a, b) =>
    (a.endedAtIso || a.startedAtIso).localeCompare(b.endedAtIso || b.startedAtIso),
  );

  for (const session of ordered) {
    const bucketMode = comparableMode(session.exerciseMode);
    const bucket =
      bucketMode === 'play' ? play : bucketMode === 'recite-line' ? recite : ambiguous;
    bucket.sessionCount += 1;
    if (bucket.sampleSessionIds.length < 8) {
      bucket.sampleSessionIds.push(session.id);
    }
    const rate = firstTryRate(session);
    if (rate != null) {
      bucket.bestFirstTryRatePercent =
        bucket.bestFirstTryRatePercent == null
          ? rate
          : Math.max(bucket.bestFirstTryRatePercent, rate);
    }
    if (bucketMode === 'play') {
      playStreak = isPerfect(session) ? playStreak + 1 : 0;
      play.bestPerfectStreak = Math.max(play.bestPerfectStreak, playStreak);
    } else if (bucketMode === 'recite-line') {
      reciteStreak = isPerfect(session) ? reciteStreak + 1 : 0;
      recite.bestPerfectStreak = Math.max(recite.bestPerfectStreak, reciteStreak);
    }
  }

  return { play, recite, ambiguous };
}
