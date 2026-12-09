/**
 * Functional openings PR — assistance, end menus, course nav, family balance.
 */
import assert from 'node:assert/strict';
import { describe, it, beforeEach } from 'node:test';
import { Chess } from 'chess.js';
import { ContinueLineSession } from '../../continueLine/ContinueLineSession.ts';
import { buildRepertoire } from '../../repertoire/repertoireTree.ts';
import {
  resolveExpectedMoveInfo,
  hintCueFromSan,
  qualifyAssistanceForStats,
  emptyAssistanceCounters,
} from '../index.ts';
import {
  buildAssistanceActions,
  buildOpeningExerciseEndMenu,
  buildReviewEndActions,
  buildStudyEndActions,
  hasOtherStudyVariant,
  pickOtherStudyVariant,
  buildViewCourseHref,
  parkOpeningExerciseAttempt,
  takeParkedOpeningExerciseAttempt,
  __resetParkedOpeningExerciseForTests,
} from '../../openingExerciseNav/index.ts';
import {
  buildFamilyBalancedOrder,
  familyDiversityRatio,
  pickFamilyBalancedLine,
  pickNextIntelligentLive,
  buildOpeningSessionPlan,
  emptyAdaptiveState,
  __resetOpeningSessionQueueForTests,
} from '../../openingRevision/index.ts';
import type { OpeningRevisionCandidate } from '../../openingRevision/types.ts';
import { buildOpeningTrainingRecords } from '../../records/openingTrainingRecords.ts';
import type { OpeningTrainingSession } from '../../openingStats/types.ts';
import { OpeningReviewAttempt } from '../../repertoire/openingReviewAttempt.ts';

const ITALIAN = `
[Event "Italian"]
1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 *
`;

function fixedPath(sans: string[]) {
  const path = {
    id: `fixed|${sans.join(' ')}`,
    sans: [...sans],
    fensBefore: [] as string[],
    choices: [] as never[],
  };
  const tmp = new Chess();
  for (const san of path.sans) {
    path.fensBefore.push(tmp.fen());
    tmp.move(san);
  }
  return path;
}

function playSan(session: ContinueLineSession, san: string) {
  const probe = new Chess(session.snapshot().currentFen);
  const move = probe.move(san);
  assert.ok(move);
  return session.applyChessMove(move);
}

describe('assistance before any error (Réciter)', () => {
  it('allows hint and reveal-move without a prior mistake', () => {
    const rep = buildRepertoire(ITALIAN);
    const session = new ContinueLineSession();
    session.start(rep, 'Italian', {
      path: fixedPath(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5']),
      trainingSide: 'white',
    });
    session.beginRecitation();
    assert.equal(session.snapshot().awaitingRetry, false);

    const hint = session.hintExpectedMove();
    assert.equal(hint.kind, 'hinted');
    // Lot 04: level-1 cue is a localised piece sentence (pawn for 1.e4).
    assert.match(String(hint.cue ?? ''), /pion|pawn|P/i);
    assert.equal(session.snapshot().hintsUsed, 1);
    assert.equal(session.snapshot().correctCount, 0); // did not advance

    const reveal = session.revealExpectedMove();
    assert.equal(reveal.kind, 'revealed');
    assert.equal(session.snapshot().revealedCount, 1);
    assert.equal(session.snapshot().correctCount, 1);
  });

  it('reveal-line marks fullSolutionRequested and highlights next SAN', () => {
    const rep = buildRepertoire(ITALIAN);
    const session = new ContinueLineSession();
    session.start(rep, 'Italian', {
      path: fixedPath(['e4', 'e5', 'Nf3', 'Nc6']),
      trainingSide: 'white',
    });
    session.beginRecitation();
    const line = session.revealRestOfLine();
    assert.equal(line.kind, 'line-revealed');
    assert.equal(session.snapshot().fullSolutionRequested, true);
    assert.equal(line.remainingSans[0], 'e4');
    assert.deepEqual(session.snapshot().validAlternatives, ['e4']);
  });

  it('never auto-advances on a wrong legal move', () => {
    const rep = buildRepertoire(ITALIAN);
    const session = new ContinueLineSession();
    session.start(rep, 'Italian', {
      path: fixedPath(['e4', 'e5', 'Nf3']),
      trainingSide: 'white',
    });
    session.beginRecitation();
    playSan(session, 'd4');
    assert.equal(session.snapshot().awaitingRetry, true);
    assert.equal(session.snapshot().correctCount, 0);
    assert.equal(session.snapshot().recitedSans.length, 0);
  });
});

describe('Play review attempt hints', () => {
  it('tracks hint plies separately from reveals', () => {
    const attempt = new OpeningReviewAttempt(4);
    attempt.markHint(0);
    attempt.markReveal(2);
    const snap = attempt.snapshot();
    assert.equal(snap.hintsUsed, 1);
    assert.equal(snap.revealedMoveCount, 1);
    assert.equal(snap.isSuccess, false);
    assert.deepEqual(snap.hintPlies, [0]);
  });
});

describe('expected move geometry', () => {
  it('resolves from/to for arrows', () => {
    const info = resolveExpectedMoveInfo({
      fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      san: 'e4',
      plyIndex: 0,
    });
    assert.ok(info);
    assert.equal(info.from, 'e2');
    assert.equal(info.to, 'e4');
    assert.equal(hintCueFromSan('Nf3'), 'N');
    assert.equal(hintCueFromSan('e4'), 'P');
  });
});

describe('end action models', () => {
  it('exposes three assistance levels before error gate', () => {
    const actions = buildAssistanceActions({ boardVisible: false });
    assert.ok(actions.some((a) => a.id === 'hint'));
    assert.ok(actions.some((a) => a.id === 'reveal-move'));
    assert.ok(actions.some((a) => a.id === 'reveal-line'));
    assert.ok(actions.some((a) => a.id === 'view-course'));
  });

  it('hides other-variant when the course has a single line', () => {
    const actions = buildStudyEndActions({
      mode: 'play',
      hasOtherVariant: false,
    });
    assert.equal(actions.some((a) => a.id === 'other-variant'), false);
    assert.ok(actions.some((a) => a.id === 'return-to-course'));
  });

  it('study Play end menu exposes Analyze (Lot 13C bis)', () => {
    const actions = buildStudyEndActions({
      mode: 'play',
      hasOtherVariant: true,
    });
    assert.ok(actions.some((a) => a.id === 'analyze-game'));
    assert.equal(
      buildStudyEndActions({ mode: 'recite-line', hasOtherVariant: false }).some(
        (a) => a.id === 'analyze-game',
      ),
      false,
    );
  });

  it('review end keeps next/replay/view-course/finish', () => {
    const actions = buildReviewEndActions({ mode: 'recite-line', boardRevealed: false });
    assert.ok(actions.some((a) => a.id === 'next-line'));
    assert.ok(actions.some((a) => a.id === 'replay-line'));
    assert.ok(actions.some((a) => a.id === 'view-course'));
    assert.ok(actions.some((a) => a.id === 'reveal-board'));
  });

  it('builds contextual menus without inventing unavailable actions', () => {
    const menu = buildOpeningExerciseEndMenu({
      context: 'study',
      mode: 'play',
      phase: 'line-complete',
      hasOtherVariant: true,
    });
    assert.ok(menu.actions.some((a) => a.id === 'other-variant'));
  });
});

describe('study next variant', () => {
  it('does not replay the same path id', () => {
    const paths = [
      fixedPath(['e4', 'e5', 'Nf3']),
      fixedPath(['e4', 'e5', 'Nc3']),
    ];
    assert.equal(hasOtherStudyVariant(paths, paths[0]!.id), true);
    const next = pickOtherStudyVariant(paths, paths[0]!.id, { rng: () => 0 });
    assert.ok(next);
    assert.notEqual(next.id, paths[0]!.id);
    assert.equal(pickOtherStudyVariant([paths[0]!], paths[0]!.id), null);
  });
});

describe('course parking / href', () => {
  beforeEach(() => __resetParkedOpeningExerciseForTests());

  it('parks attempt identity for non-duplicating return', () => {
    parkOpeningExerciseAttempt({
      attemptId: 'osess-1',
      mode: 'recite-line',
      origin: 'review',
      fileId: 'f1',
      folderId: 'fold',
      pathId: 'p1',
      pathSans: ['e4'],
      playedSans: ['e4'],
      focusPly: 2,
      side: 'white',
      attemptPersisted: false,
      hintsUsed: 1,
      revealedMoveCount: 0,
      fullSolutionRequested: false,
      boardHidden: true,
      courseConsulted: true,
      parkedAtMs: 1,
    });
    const href = buildViewCourseHref({
      fileId: 'f1',
      folderId: 'fold',
      pathId: 'p1',
      ply: 2,
      returnTo: 'continue',
    });
    assert.match(href, /from=exercise/);
    assert.match(href, /returnTo=continue/);
    const taken = takeParkedOpeningExerciseAttempt();
    assert.equal(taken?.attemptId, 'osess-1');
    assert.equal(takeParkedOpeningExerciseAttempt(), null);
  });
});

describe('family-balanced random', () => {
  it('does not let a dense family monopolize a long sequence', () => {
    const lines = [
      ...Array.from({ length: 20 }, (_, i) => ({
        key: `maroczy:${i}`,
        familyId: 'maroczy',
      })),
      ...Array.from({ length: 2 }, (_, i) => ({
        key: `italian:${i}`,
        familyId: 'italian',
      })),
      ...Array.from({ length: 2 }, (_, i) => ({
        key: `slav:${i}`,
        familyId: 'slav',
      })),
    ];
    let seed = 0;
    const rng = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return (seed % 1000) / 1000;
    };
    const order = buildFamilyBalancedOrder(lines, { rng });
    assert.equal(order.length, lines.length);
    const first12Families = order.slice(0, 12).map((l) => l.familyId);
    const diversity = familyDiversityRatio(first12Families);
    assert.ok(diversity >= 0.25, `expected diversity, got ${diversity}`);

    const picks = Array.from({ length: 60 }, () =>
      pickFamilyBalancedLine(lines, { rng, recentKeys: [], avoidRecent: 1 }),
    );
    const maroczyShare =
      picks.filter((p) => p?.familyId === 'maroczy').length / picks.length;
    assert.ok(maroczyShare < 0.7, `Maróczy share too high: ${maroczyShare}`);
  });
});

describe('intelligent free-length + live pick', () => {
  beforeEach(() => __resetOpeningSessionQueueForTests());

  function cand(
    id: string,
    status: 'new' | 'due' | 'fragile' = 'new',
    folderId = 'f',
  ): OpeningRevisionCandidate {
    const state = emptyAdaptiveState({
      fileId: 'file',
      pathId: id,
      contentRevision: 0,
      exerciseMode: 'recite-line',
      trainingSide: 'white',
    });
    if (status !== 'new') {
      state.status = status;
      state.scorePercent = status === 'fragile' ? 40 : 80;
      state.nextDueAtIso =
        status === 'due' || status === 'fragile'
          ? '2020-01-01T00:00:00.000Z'
          : null;
    }
    return {
      fileId: 'file',
      pathId: id,
      folderId,
      side: 'white',
      contentRevision: 0,
      displayName: id,
      pathSans: ['e4'],
      state,
    };
  }

  it('free intelligent does not collapse to 10', () => {
    const candidates = Array.from({ length: 25 }, (_, i) => cand(`p${i}`, 'due'));
    const plan = buildOpeningSessionPlan({
      strategy: 'intelligent',
      candidates,
      count: 0,
    });
    assert.ok(plan.items.length > 10);
    assert.ok(plan.notes.includes('free-length'));
  });

  it('live pick prefers unused keys then avoids last key', () => {
    const candidates = [cand('a', 'due'), cand('b', 'due'), cand('c', 'new')];
    const first = pickNextIntelligentLive({
      candidates,
      usedKeys: [],
      lastKey: null,
      rng: () => 0.9, // prefer revision
    });
    assert.ok(first);
    const second = pickNextIntelligentLive({
      candidates,
      usedKeys: [`file:${first!.candidate.pathId}`],
      lastKey: `file:${first!.candidate.pathId}`,
      rng: () => 0.9,
    });
    assert.ok(second);
    assert.notEqual(second.candidate.pathId, first!.candidate.pathId);
  });
});

describe('records separated by mode', () => {
  it('does not mix play and recite bests; keeps ambiguous aside', () => {
    const sessions: OpeningTrainingSession[] = [
      {
        id: '1',
        exerciseMode: 'play',
        trainingSide: 'white',
        status: 'completed',
        startedAtIso: '2024-01-01T00:00:00.000Z',
        endedAtIso: '2024-01-01T00:05:00.000Z',
        activeDurationMs: 300_000,
        lineIds: ['p'],
        fileIds: ['f'],
        expectedUserMoves: 4,
        presentedUserMoves: 4,
        resolvedUserMoves: 4,
        firstTryCorrect: 4,
        autonomousCorrect: 4,
        assistedCorrect: 0,
        wrongLegal: 0,
        technicalErrors: 0,
        hintsUsed: 0,
        revealedCount: 0,
        eventIds: [],
      },
      {
        id: '2',
        exerciseMode: 'recite-line',
        trainingSide: 'white',
        status: 'completed',
        startedAtIso: '2024-01-02T00:00:00.000Z',
        endedAtIso: '2024-01-02T00:05:00.000Z',
        activeDurationMs: 300_000,
        lineIds: ['p'],
        fileIds: ['f'],
        expectedUserMoves: 4,
        presentedUserMoves: 4,
        resolvedUserMoves: 4,
        firstTryCorrect: 2,
        autonomousCorrect: 2,
        assistedCorrect: 0,
        wrongLegal: 1,
        technicalErrors: 0,
        hintsUsed: 0,
        revealedCount: 0,
        eventIds: [],
      },
      {
        id: '3',
        exerciseMode: 'review',
        trainingSide: 'white',
        status: 'completed',
        startedAtIso: '2024-01-03T00:00:00.000Z',
        endedAtIso: '2024-01-03T00:05:00.000Z',
        activeDurationMs: 300_000,
        lineIds: ['p'],
        fileIds: ['f'],
        expectedUserMoves: 4,
        presentedUserMoves: 4,
        resolvedUserMoves: 4,
        firstTryCorrect: 3,
        autonomousCorrect: 3,
        assistedCorrect: 0,
        wrongLegal: 0,
        technicalErrors: 0,
        hintsUsed: 0,
        revealedCount: 0,
        eventIds: [],
      },
    ];
    const model = buildOpeningTrainingRecords(sessions);
    assert.equal(model.play.sessionCount, 1);
    assert.equal(model.play.bestFirstTryRatePercent, 100);
    assert.equal(model.recite.sessionCount, 1);
    assert.equal(model.recite.bestFirstTryRatePercent, 50);
    assert.equal(model.ambiguous.sessionCount, 1);
  });
});

describe('assistance stats qualification', () => {
  it('maps hint / reveal / full line without inventing zeros for unknown', () => {
    const patch = qualifyAssistanceForStats({
      ...emptyAssistanceCounters(),
      hintsUsed: 2,
      revealedMoveCount: 1,
      fullSolutionRequested: true,
    });
    assert.equal(patch.hintsUsed, 2);
    assert.ok(patch.revealedCount >= 1);
    assert.equal(patch.fullSolutionRequested, true);
  });
});
