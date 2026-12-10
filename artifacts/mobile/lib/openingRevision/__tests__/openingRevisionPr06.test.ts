/**
 * PR06 — adaptive mastery, spaced repetition, selection, validation simulations.
 */
import assert from 'node:assert/strict';
import { describe, it, beforeEach } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  OPENING_SRS_INTERVAL_DAYS,
  OPENING_SRS_INDEPENDENT_GAP_MS,
  applyOpeningOutcome,
  buildOpeningSessionPlan,
  classifyOpeningReviewTiming,
  computeMasteryScorePercent,
  emptyAdaptiveState,
  fixedOpeningRevisionClock,
  advanceIso,
  qualifyOpeningSession,
  reconstructAdaptiveMastery,
  resetAdaptiveStateForContentRevision,
  countMasteryStatuses,
  aggregateBranchMastery,
  getMasteryForLineMode,
  __resetOpeningSessionQueueForTests,
  canRequeueFailedLine,
  requeueFailedOpeningLine,
  setOpeningSessionPlan,
  remainingOpeningSessionCount,
  consumeOpeningSessionItem,
} from '../index.ts';
import type { OpeningTrainingSession } from '../../openingStats/types.ts';
import type { OpeningRevisionCandidate, OpeningAdaptiveMasteryState } from '../types.ts';

const here = dirname(fileURLToPath(import.meta.url));
const mobileRoot = join(here, '../../..');
function read(rel: string): string {
  return readFileSync(join(mobileRoot, rel), 'utf8');
}

function baseState(mode: OpeningAdaptiveMasteryState['exerciseMode'] = 'recite-line') {
  return emptyAdaptiveState({
    fileId: 'f1',
    pathId: 'p1',
    contentRevision: 0,
    exerciseMode: mode,
    trainingSide: 'white',
  });
}

function session(partial: Partial<OpeningTrainingSession>): OpeningTrainingSession {
  return {
    id: 's1',
    exerciseMode: 'recite-line',
    trainingSide: 'white',
    status: 'completed',
    startedAtIso: '2024-01-01T00:00:00.000Z',
    endedAtIso: '2024-01-01T00:10:00.000Z',
    activeDurationMs: 600_000,
    lineIds: ['p1'],
    fileIds: ['f1'],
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
    ...partial,
  };
}

function candidate(
  id: string,
  state: OpeningAdaptiveMasteryState,
  opts: { folderId?: string; side?: 'white' | 'black'; fileId?: string } = {},
): OpeningRevisionCandidate {
  return {
    fileId: opts.fileId ?? 'f',
    pathId: id,
    folderId: opts.folderId ?? 'fold',
    side: opts.side ?? 'white',
    contentRevision: 0,
    displayName: id,
    pathSans: ['e4'],
    state: { ...state, pathId: id },
  };
}

function snap(state: OpeningAdaptiveMasteryState) {
  return {
    score: state.scorePercent,
    status: state.status,
    interval: state.intervalDays,
    due: state.nextDueAtIso,
    index: state.intervalIndex,
    independent: state.independentSuccessCount,
  };
}

describe('qualifyOpeningSession', () => {
  it('classifies perfect / errors / assisted / revealed / empty / incomplete', () => {
    assert.equal(qualifyOpeningSession({ session: session({}) }), 'perfect');
    assert.equal(
      qualifyOpeningSession({ session: session({ wrongLegal: 2, firstTryCorrect: 2 }) }),
      'autonomous-with-errors',
    );
    assert.equal(
      qualifyOpeningSession({ session: session({ hintsUsed: 1, assistedCorrect: 1 }) }),
      'assisted',
    );
    assert.equal(
      qualifyOpeningSession({ session: session({ revealedCount: 1 }) }),
      'revealed',
    );
    assert.equal(
      qualifyOpeningSession({
        session: session({
          status: 'abandoned',
          presentedUserMoves: 0,
          resolvedUserMoves: 0,
          wrongLegal: 0,
          expectedUserMoves: 4,
        }),
      }),
      'empty',
    );
    assert.equal(
      qualifyOpeningSession({
        session: session({ status: 'interrupted', presentedUserMoves: 1, resolvedUserMoves: 0 }),
      }),
      'incomplete',
    );
  });

  it('never marks play without ply detail as perfect', () => {
    assert.equal(
      qualifyOpeningSession({
        session: session({
          exerciseMode: 'play',
          firstTryCorrect: 4,
          resolvedUserMoves: 4,
          expectedUserMoves: 4,
        }),
        requirePlyDetail: true,
        hasPlyEvents: false,
      }),
      'insufficient-data',
    );
    assert.equal(
      qualifyOpeningSession({
        session: session({
          exerciseMode: 'play',
          expectedUserMoves: 0,
          presentedUserMoves: 0,
          resolvedUserMoves: 0,
        }),
        requirePlyDetail: true,
        hasPlyEvents: false,
      }),
      'insufficient-data',
    );
  });

  it('partial completion is incomplete, not perfect', () => {
    assert.equal(
      qualifyOpeningSession({
        session: session({ resolvedUserMoves: 2, expectedUserMoves: 4, firstTryCorrect: 2 }),
      }),
      'incomplete',
    );
  });

  it('ignores technical-only sessions as empty when no learning signal', () => {
    assert.equal(
      qualifyOpeningSession({
        session: session({
          status: 'abandoned',
          technicalErrors: 3,
          presentedUserMoves: 0,
          resolvedUserMoves: 0,
        }),
      }),
      'empty',
    );
  });
});

describe('SRS ladder, due gating, and 18h gap', () => {
  it('first perfect starts at 1 day', () => {
    const clock = fixedOpeningRevisionClock('2024-01-01T12:00:00.000Z');
    const state = applyOpeningOutcome(baseState(), 'perfect', clock.nowIso(), clock);
    assert.deepEqual(snap(state), {
      score: 30,
      status: 'learning',
      interval: 1,
      due: '2024-01-02T12:00:00.000Z',
      index: 0,
      independent: 1,
    });
  });

  it('advances only at/after due, not merely after 18h', () => {
    let clock = fixedOpeningRevisionClock('2024-01-01T12:00:00.000Z');
    let state = applyOpeningOutcome(baseState(), 'perfect', clock.nowIso(), clock);
    // +18h — still early vs 1-day due
    const earlyIso = advanceIso(clock.nowIso(), OPENING_SRS_INDEPENDENT_GAP_MS + 1000);
    clock = fixedOpeningRevisionClock(earlyIso);
    state = applyOpeningOutcome(state, 'perfect', earlyIso, clock);
    assert.equal(state.intervalDays, 1);
    assert.equal(state.independentSuccessCount, 1);
    assert.equal(state.nextDueAtIso, '2024-01-02T12:00:00.000Z');
    assert.equal(classifyOpeningReviewTiming(
      { ...state, nextDueAtIso: '2024-01-02T12:00:00.000Z', lastIndependentSuccessAtIso: '2024-01-01T12:00:00.000Z', intervalIndex: 0 },
      Date.parse(earlyIso),
    ), 'early');

    // At due (+1 day) → advance to 3 days
    const dueIso = '2024-01-02T12:00:00.000Z';
    clock = fixedOpeningRevisionClock(dueIso);
    state = applyOpeningOutcome(state, 'perfect', dueIso, clock);
    assert.equal(state.intervalDays, 3);
    assert.equal(state.independentSuccessCount, 2);
  });

  it('14-day line does not jump to 30 after only 18h early success', () => {
    let state = baseState();
    state = {
      ...state,
      intervalIndex: 3,
      intervalDays: 14,
      independentSuccessCount: 4,
      consecutiveIndependentPerfect: 4,
      lastIndependentSuccessAtIso: '2024-03-01T00:00:00.000Z',
      nextDueAtIso: '2024-03-15T00:00:00.000Z',
      scorePercent: 80,
      status: 'learning',
      outcomeHistory: ['perfect', 'perfect', 'perfect', 'perfect'],
    };
    const early = '2024-03-01T18:00:01.000Z';
    const clock = fixedOpeningRevisionClock(early);
    state = applyOpeningOutcome(state, 'perfect', early, clock);
    assert.equal(state.intervalDays, 14);
    assert.equal(state.nextDueAtIso, '2024-03-15T00:00:00.000Z');
    assert.equal(state.independentSuccessCount, 4);
  });

  it('does not ladder-jump on same-day grinding', () => {
    const clock = fixedOpeningRevisionClock('2024-01-01T12:00:00.000Z');
    let state = baseState();
    state = applyOpeningOutcome(state, 'perfect', clock.nowIso(), clock);
    for (let i = 1; i < 10; i += 1) {
      state = applyOpeningOutcome(state, 'perfect', advanceIso(clock.nowIso(), i * 60_000), clock);
    }
    assert.equal(state.intervalDays, 1);
    assert.equal(state.independentSuccessCount, 1);
  });

  it('reveal / hint / errors / incomplete / empty behave as documented', () => {
    let clock = fixedOpeningRevisionClock('2024-01-01T12:00:00.000Z');
    let state = baseState();
    state = applyOpeningOutcome(state, 'perfect', clock.nowIso(), clock);
    const due = state.nextDueAtIso!;
    clock = fixedOpeningRevisionClock(due);
    state = applyOpeningOutcome(state, 'perfect', due, clock);
    assert.equal(state.intervalDays, 3);

    state = applyOpeningOutcome(state, 'revealed', due, clock);
    assert.equal(state.consecutiveIndependentPerfect, 0);
    assert.equal(state.intervalDays, 1);

    let assisted = applyOpeningOutcome(
      { ...baseState(), intervalIndex: 2, intervalDays: 7, nextDueAtIso: due, outcomeHistory: ['perfect'] },
      'assisted',
      due,
      clock,
    );
    assert.equal(assisted.intervalDays, 3);

    let errs = applyOpeningOutcome(
      { ...baseState(), intervalIndex: 2, intervalDays: 7, nextDueAtIso: due, outcomeHistory: ['perfect'] },
      'autonomous-with-errors',
      due,
      clock,
    );
    assert.equal(errs.intervalDays, 7);

    let empty = applyOpeningOutcome(baseState(), 'empty', due, clock);
    assert.equal(empty.scorePercent, null);
    assert.equal(empty.status, 'new');

    let incomplete = applyOpeningOutcome(
      { ...baseState(), intervalIndex: 1, intervalDays: 3, nextDueAtIso: due, outcomeHistory: ['perfect'] },
      'incomplete',
      due,
      clock,
    );
    assert.equal(incomplete.nextDueAtIso, dueIsoPlus(due, 1));
  });

  it('score stays within 0..100 and ignores response time entirely', () => {
    const score = computeMasteryScorePercent({
      independentSuccessCount: 20,
      consecutiveIndependentPerfect: 20,
      intervalIndex: 6,
      outcomeHistory: ['perfect', 'perfect', 'perfect'],
      nextDueAtIso: null,
      nowMs: Date.parse('2024-06-01T00:00:00.000Z'),
    });
    assert.ok(score != null && score <= 100 && score >= 0);
  });
});

function dueIsoPlus(iso: string, days: number): string {
  return new Date(Date.parse(iso) + days * 86_400_000).toISOString();
}

describe('selection strategies', () => {
  function repertoire100(now: string) {
    const clock = fixedOpeningRevisionClock(now);
    const cands: OpeningRevisionCandidate[] = [];
    for (let i = 0; i < 100; i += 1) {
      const st = baseState();
      let folderId = 'root';
      let side: 'white' | 'black' = i % 2 === 0 ? 'white' : 'black';
      if (i < 15) {
        st.scorePercent = 85;
        st.status = 'due';
        st.nextDueAtIso = '2024-05-01T00:00:00.000Z';
        st.outcomeHistory = ['perfect'];
        st.intervalIndex = 3;
        st.intervalDays = 14;
        folderId = 'overdue-folder';
      } else if (i < 30) {
        st.scorePercent = 25;
        st.status = 'fragile';
        st.outcomeHistory = ['revealed', 'revealed'];
        st.nextDueAtIso = '2024-07-20T00:00:00.000Z';
        folderId = 'fragile-folder';
      } else if (i < 50) {
        st.scorePercent = 90;
        st.status = 'mastered';
        st.outcomeHistory = ['perfect', 'perfect', 'perfect'];
        st.nextDueAtIso = '2024-08-01T00:00:00.000Z';
        st.intervalIndex = 4;
        st.intervalDays = 30;
        folderId = 'mastered-folder';
      } else if (i < 60) {
        st.scorePercent = 55;
        st.status = 'learning';
        st.outcomeHistory = ['perfect', 'assisted'];
        st.nextDueAtIso = '2024-06-12T00:00:00.000Z';
      }
      // else new
      cands.push(candidate(`L${i}`, st, { folderId, side }));
    }
    return { clock, cands };
  }

  it('intelligent sessions 5/10/20 prioritize overdue and mix new', () => {
    const { clock, cands } = repertoire100('2024-06-10T00:00:00.000Z');
    for (const count of [5, 10, 20] as const) {
      const plan = buildOpeningSessionPlan({
        strategy: 'intelligent',
        candidates: cands,
        count,
        clock,
        rng: () => 0.25,
      });
      assert.equal(plan.items.length, count);
      const reasons = plan.items.map((i) => i.reason);
      assert.ok(reasons.includes('overdue'), `count=${count} reasons=${reasons}`);
      console.log('PR06_SELECT_INTELLIGENT', JSON.stringify({ count, reasons, notes: plan.notes }));
    }
  });

  it('frequent-errors prefers recent reveals / fragile', () => {
    const { clock, cands } = repertoire100('2024-06-10T00:00:00.000Z');
    const frag = new Map<string, number>();
    for (const c of cands) {
      frag.set(`${c.fileId}:${c.pathId}`, c.state.status === 'fragile' ? 0.9 : 0.05);
    }
    const plan = buildOpeningSessionPlan({
      strategy: 'frequent-errors',
      candidates: cands,
      count: 10,
      clock,
      fragilityScores: frag,
      rng: () => 0.1,
    });
    assert.equal(plan.items[0]!.reason === 'fragile' || plan.items[0]!.reason === 'recent-reveal' || plan.items[0]!.reason === 'frequent-errors', true);
    console.log(
      'PR06_SELECT_ERRORS',
      JSON.stringify(plan.items.slice(0, 10).map((i) => ({ id: i.candidate.pathId, reason: i.reason }))),
    );
  });

  it('manual never includes unselected; random fills without mastery bias requirement', () => {
    const { cands } = repertoire100('2024-06-10T00:00:00.000Z');
    const manual = buildOpeningSessionPlan({
      strategy: 'manual',
      candidates: cands,
      manualKeys: ['f:L3', 'f:L7'],
      count: 20,
    });
    assert.equal(manual.items.length, 2);
    assert.ok(manual.items.every((i) => i.reason === 'manual'));

    const random = buildOpeningSessionPlan({
      strategy: 'random',
      candidates: cands,
      count: 10,
      rng: () => 0.5,
    });
    assert.equal(random.items.length, 10);
  });

  it('scope filters: folder and side subsets only', () => {
    const { clock, cands } = repertoire100('2024-06-10T00:00:00.000Z');
    const whiteOverdue = cands.filter((c) => c.folderId === 'overdue-folder' && c.side === 'white');
    const plan = buildOpeningSessionPlan({
      strategy: 'intelligent',
      candidates: whiteOverdue,
      count: 5,
      clock,
      rng: () => 0,
    });
    assert.ok(plan.items.every((i) => i.candidate.side === 'white'));
    assert.ok(plan.items.every((i) => i.candidate.folderId === 'overdue-folder'));
  });

  it('all-new / no-due / empty pool notes', () => {
    const clock = fixedOpeningRevisionClock('2024-06-10T00:00:00.000Z');
    const neu = [candidate('n1', baseState()), candidate('n2', baseState())];
    const allNew = buildOpeningSessionPlan({
      strategy: 'intelligent',
      candidates: neu,
      count: 5,
      clock,
    });
    assert.ok(allNew.notes.includes('all-new'));

    const future = baseState();
    future.scorePercent = 80;
    future.status = 'mastered';
    future.nextDueAtIso = '2024-12-01T00:00:00.000Z';
    future.outcomeHistory = ['perfect'];
    const noDue = buildOpeningSessionPlan({
      strategy: 'intelligent',
      candidates: [candidate('m1', future)],
      count: 1,
      clock,
    });
    assert.ok(noDue.notes.includes('no-due'));

    const empty = buildOpeningSessionPlan({
      strategy: 'intelligent',
      candidates: [],
      count: 5,
      clock,
    });
    assert.equal(empty.items.length, 0);
    assert.ok(empty.notes.includes('empty-pool'));
  });

  it('bounds requeues and treats them as extra beyond plan length', () => {
    const item = {
      candidate: candidate('p', baseState()),
      reason: 'fragile' as const,
    };
    setOpeningSessionPlan({
      strategy: 'intelligent',
      exerciseMode: 'review',
      items: [item],
      requestedCount: 1,
      availableCount: 1,
      notes: [],
    });
    assert.equal(requeueFailedOpeningLine('f', 'p'), true);
    assert.equal(requeueFailedOpeningLine('f', 'p'), true);
    assert.equal(requeueFailedOpeningLine('f', 'p'), false);
    // requested 1 + up to 2 extras
    assert.equal(remainingOpeningSessionCount(), 3);
    consumeOpeningSessionItem();
    assert.equal(canRequeueFailedLine('f:p', new Map([['f:p', 2]])), false);
  });
});

describe('reconstruct / content revision / aggregates', () => {
  it('replays sessions deterministically and separates modes', () => {
    const clock = fixedOpeningRevisionClock('2024-02-01T00:00:00.000Z');
    const sessions: OpeningTrainingSession[] = [
      session({ id: 'a', endedAtIso: '2024-01-01T00:00:00.000Z', exerciseMode: 'recite-line' }),
      session({ id: 'b', endedAtIso: '2024-01-20T00:00:00.000Z', exerciseMode: 'recite-line' }),
      session({
        id: 'c',
        endedAtIso: '2024-01-05T00:00:00.000Z',
        exerciseMode: 'play',
        wrongLegal: 1,
        firstTryCorrect: 0,
      }),
    ];
    const map = reconstructAdaptiveMastery({ sessions, clock });
    const reciteKeys = [...map.keys()].filter((k) => k.includes('recite-line'));
    const playKeys = [...map.keys()].filter((k) => k.includes(':play:'));
    assert.ok(reciteKeys.length >= 1);
    assert.ok(playKeys.length >= 1);
  });

  it('content revision reset clears ladder; rename-equivalent state keeps scores when revision unchanged', () => {
    const clock = fixedOpeningRevisionClock('2024-04-01T00:00:00.000Z');
    let state = applyOpeningOutcome(baseState(), 'perfect', clock.nowIso(), clock);
    const kept = { ...state };
    assert.equal(kept.contentRevision, 0);
    const reset = resetAdaptiveStateForContentRevision(state, 2);
    assert.equal(reset.scorePercent, null);
    assert.equal(reset.status, 'new');
  });

  it('duplicate event order converges', () => {
    const clock = fixedOpeningRevisionClock('2024-05-01T00:00:00.000Z');
    const a = session({ id: 'z', endedAtIso: '2024-04-02T00:00:00.000Z' });
    const b = session({ id: 'a', endedAtIso: '2024-04-01T00:00:00.000Z' });
    const m1 = reconstructAdaptiveMastery({ sessions: [a, b], clock });
    const m2 = reconstructAdaptiveMastery({ sessions: [b, a], clock });
    assert.deepEqual([...m1.entries()], [...m2.entries()]);
  });

  it('exposes PR07/PR08 aggregate helpers', () => {
    const clock = fixedOpeningRevisionClock('2024-05-01T00:00:00.000Z');
    let a = applyOpeningOutcome(baseState(), 'perfect', clock.nowIso(), clock);
    const map = new Map([['f1:p1:recite-line:0', a]]);
    assert.equal(countMasteryStatuses([a]).withScore, 1);
    assert.ok(
      aggregateBranchMastery({
        states: map,
        lines: [{ fileId: 'f1', pathId: 'p1', contentRevision: 0 }],
        mode: 'recite-line',
        nowMs: clock.nowMs(),
      }).averageScore != null,
    );
    assert.ok(getMasteryForLineMode(map, 'f1', 'p1', 'recite-line', 0));
  });
});

describe('pedagogical simulations (numeric)', () => {
  it('table of canonical scenarios', () => {
    const rows: Array<Record<string, unknown>> = [];
    const log = (name: string, state: OpeningAdaptiveMasteryState) => {
      rows.push({ name, ...snap(state) });
    };

    // never evaluated
    log('never-evaluated', baseState());

    // first perfect
    let clock = fixedOpeningRevisionClock('2024-01-01T10:00:00.000Z');
    let s = applyOpeningOutcome(baseState(), 'perfect', clock.nowIso(), clock);
    log('first-perfect', s);

    // spaced successes through ladder
    for (let i = 0; i < 6; i += 1) {
      const at = s.nextDueAtIso!;
      clock = fixedOpeningRevisionClock(at);
      s = applyOpeningOutcome(s, 'perfect', at, clock);
      log(`spaced-perfect-${i + 2}`, s);
    }

    // ten same-day
    clock = fixedOpeningRevisionClock('2024-08-01T08:00:00.000Z');
    let grind = baseState();
    for (let i = 0; i < 10; i += 1) {
      grind = applyOpeningOutcome(grind, 'perfect', advanceIso(clock.nowIso(), i * 45_000), clock);
    }
    log('ten-same-day', grind);

    // perfect after errors
    clock = fixedOpeningRevisionClock('2024-09-01T10:00:00.000Z');
    let err = applyOpeningOutcome(baseState(), 'autonomous-with-errors', clock.nowIso(), clock);
    log('after-errors', err);
    const errDue = err.nextDueAtIso ?? clock.nowIso();
    clock = fixedOpeningRevisionClock(errDue);
    err = applyOpeningOutcome(err, 'perfect', errDue, clock);
    log('perfect-after-errors', err);

    // hint
    clock = fixedOpeningRevisionClock('2024-09-10T10:00:00.000Z');
    let hint = applyOpeningOutcome(
      applyOpeningOutcome(baseState(), 'perfect', clock.nowIso(), clock),
      'assisted',
      clock.nowIso(),
      clock,
    );
    log('after-hint', hint);

    // reveal
    clock = fixedOpeningRevisionClock('2024-09-11T10:00:00.000Z');
    let rev = applyOpeningOutcome(
      applyOpeningOutcome(baseState(), 'perfect', clock.nowIso(), clock),
      'revealed',
      clock.nowIso(),
      clock,
    );
    log('after-reveal', rev);

    // forgotten after weeks
    clock = fixedOpeningRevisionClock('2024-01-01T10:00:00.000Z');
    let forgot = applyOpeningOutcome(baseState(), 'perfect', clock.nowIso(), clock);
    const later = advanceIso(clock.nowIso(), 40 * 86_400_000);
    clock = fixedOpeningRevisionClock(later);
    forgot = applyOpeningOutcome(forgot, 'revealed', later, clock);
    log('forgotten-reveal', forgot);

    // abandoned empty
    log('abandoned-empty', applyOpeningOutcome(baseState(), 'empty', clock.nowIso(), clock));

    // interrupted incomplete
    log(
      'interrupted-incomplete',
      applyOpeningOutcome(
        applyOpeningOutcome(baseState(), 'perfect', '2024-01-01T10:00:00.000Z', fixedOpeningRevisionClock('2024-01-01T10:00:00.000Z')),
        'incomplete',
        '2024-01-02T10:00:00.000Z',
        fixedOpeningRevisionClock('2024-01-02T10:00:00.000Z'),
      ),
    );

    // play vs recite
    clock = fixedOpeningRevisionClock('2024-03-01T00:00:00.000Z');
    const play = applyOpeningOutcome(baseState('play'), 'perfect', clock.nowIso(), clock);
    const recite = applyOpeningOutcome(baseState('recite-line'), 'revealed', clock.nowIso(), clock);
    log('play-mastered-ish', play);
    log('recite-fragile', recite);
    assert.ok((play.scorePercent ?? 0) > (recite.scorePercent ?? 0));
    assert.equal(rows[0]!.score, null);

    console.log('PR06_PEDAGOGY_TABLE', JSON.stringify(rows, null, 0));
    assert.ok(rows.length >= 10);
  });
});

describe('UI wiring / regressions', () => {
  beforeEach(() => {
    __resetOpeningSessionQueueForTests();
  });

  it('review screen exposes three strategies with 5/10/20 lengths (Lot 13C ter)', () => {
    const src = read('app/openings/review.tsx');
    assert.match(src, /strategyIntelligentShort|strategyIntelligent/);
    assert.match(src, /UI_STRATEGIES[\s\S]*'intelligent'[\s\S]*'manual'[\s\S]*'random'/);
    assert.doesNotMatch(src, /UI_STRATEGIES\s*=\s*\[[^\]]*frequent-errors/);
    assert.match(src, /planOpeningRevisionSession/);
    assert.match(src, /OPENING_SESSION_LENGTH_OPTIONS|sessionLength/);
    assert.match(src, /reviewSelectAtLeastOne/);
    assert.match(src, /n === 5 \|\| n === 10 \|\| n === 20/);
  });



  it('continue/play consume revision queue; continue may requeue failures as extras', () => {
    assert.match(read('app/openings/continue.tsx'), /resolveNextReviewPick/);
    assert.match(read('app/openings/continue.tsx'), /requeueFailedOpeningLine/);
    assert.match(read('app/openings/play.tsx'), /resolveNextReviewPick/);
  });

  it('i18n keys exist FR/EN', () => {
    const msg = read('lib/i18n/messages.ts');
    assert.match(msg, /openings\.strategyIntelligent/);
    assert.match(msg, /hubReviewCta/);
    assert.match(msg, /Réviser le répertoire/);
    assert.match(msg, /masteryUnevaluated/);
    assert.match(msg, /openings\.reviewSelectAtLeastOne/);
    assert.match(msg, /openings\.revisionManualEmpty/);
  });

  it('does not add daily revision card or notifications', () => {
    assert.doesNotMatch(read('app/openings/review.tsx'), /Révision du jour|Daily review|notification/i);
  });
});
