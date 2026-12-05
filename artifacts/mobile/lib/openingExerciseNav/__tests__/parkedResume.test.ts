/**
 * Park / resume contract for Voir le cours round-trips.
 */
import assert from 'node:assert/strict';
import { describe, it, beforeEach } from 'node:test';
import {
  __resetParkedOpeningExerciseForTests,
  buildViewCourseHref,
  isOpeningExerciseParkedForCourse,
  parkOpeningExerciseAttempt,
  peekParkedOpeningExerciseAttempt,
  takeParkedOpeningExerciseAttempt,
} from '../index.ts';
import { ContinueLineSession } from '../../continueLine/ContinueLineSession.ts';
import { buildRepertoire } from '../../repertoire/repertoireTree.ts';
import {
  OpeningReviewAttempt,
  countUserMovesToFind,
} from '../../repertoire/openingReviewAttempt.ts';

describe('parked opening exercise resume', () => {
  beforeEach(() => __resetParkedOpeningExerciseForTests());

  it('keeps attemptId across park and take', () => {
    parkOpeningExerciseAttempt({
      attemptId: 'osess-resume-1',
      mode: 'play',
      origin: 'review',
      fileId: 'f1',
      folderId: 'fold',
      pathId: 'p1',
      pathSans: ['e4', 'e5', 'Nf3'],
      playedSans: ['e4', 'e5'],
      focusPly: 2,
      side: 'white',
      attemptPersisted: false,
      hintsUsed: 1,
      revealedMoveCount: 0,
      fullSolutionRequested: true,
      errorPlies: [2],
      errorProposedSans: { 2: 'Nc3' },
      boardHidden: false,
      courseConsulted: true,
      parkedAtMs: 1,
    });
    assert.equal(isOpeningExerciseParkedForCourse(), true);
    assert.equal(peekParkedOpeningExerciseAttempt()?.attemptId, 'osess-resume-1');
    const href = buildViewCourseHref({
      fileId: 'f1',
      pathId: 'p1',
      ply: 2,
      returnTo: 'play',
    });
    assert.match(href, /ply=2/);
    assert.match(href, /returnTo=play/);
    const taken = takeParkedOpeningExerciseAttempt('p1');
    assert.equal(taken?.attemptId, 'osess-resume-1');
    assert.equal(taken?.courseConsulted, true);
    assert.equal(isOpeningExerciseParkedForCourse(), false);
  });

  it('does not take a parked attempt for a different path', () => {
    parkOpeningExerciseAttempt({
      attemptId: 'osess-a',
      mode: 'recite-line',
      origin: 'study',
      fileId: 'f1',
      folderId: 'fold',
      pathId: 'path-a',
      pathSans: ['e4'],
      playedSans: [],
      focusPly: 0,
      side: 'white',
      attemptPersisted: false,
      hintsUsed: 0,
      revealedMoveCount: 0,
      fullSolutionRequested: false,
      boardHidden: true,
      courseConsulted: false,
      parkedAtMs: 1,
    });
    assert.equal(takeParkedOpeningExerciseAttempt('path-b'), null);
    assert.equal(peekParkedOpeningExerciseAttempt()?.pathId, 'path-a');
  });

  it('restores recite progress and course-consult assistance', () => {
    const rep = buildRepertoire('1. e4 e5 2. Nf3 Nc6 3. Bb5 *');
    const path = rep.trainingPaths?.[0];
    assert.ok(path);
    const session = new ContinueLineSession();
    session.start(rep, 'Test', {
      path,
      trainingSide: 'white',
      sourceLabel: 'Test',
    });
    const restored = session.restoreParkedProgress({
      playedSans: ['e4', 'e5', 'Nf3'],
      hintsUsed: 1,
      revealedCount: 0,
      totalErrors: 1,
      courseConsulted: true,
    });
    assert.equal(restored.phase, 'reciting');
    // After replaying e4 e5 Nf3, opponent auto-plays Nc6 → user to find Bb5.
    assert.equal(restored.progressHalfMoves, 4);
    assert.equal(restored.hintsUsed, 1);
    assert.equal(restored.totalErrors, 1);
    assert.equal(restored.fullSolutionRequested, true);
    assert.deepEqual(restored.availableSans, ['Bb5']);
  });

  it('restores play review counters from a parked snapshot', () => {
    const attempt = new OpeningReviewAttempt(
      countUserMovesToFind(['e4', 'e5', 'Nf3', 'Nc6'], 'w'),
    );
    attempt.restoreFromSnapshot({
      errorPlies: [2],
      errorProposedSans: { 2: 'Nc3' },
      hintPlies: [2],
      revealedPlies: [],
      revealedContinuation: true,
      wrongAttemptsByPly: { 2: 2 },
    });
    const snap = attempt.snapshot();
    assert.equal(snap.errorMoveCount, 1);
    assert.equal(snap.hintsUsed, 1);
    assert.equal(snap.revealedContinuation, true);
    assert.equal(snap.isSuccess, false);
    assert.equal(snap.wrongAttemptsByPly?.[2], 2);
  });
});
