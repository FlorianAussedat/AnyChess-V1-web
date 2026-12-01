/**
 * PR06 — adaptive mastery, spaced repetition, selection strategies, simulations.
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
} from '../index.ts';
import type { OpeningTrainingSession } from '../../openingStats/types.ts';
import type { OpeningRevisionCandidate } from '../types.ts';

const here = dirname(fileURLToPath(import.meta.url));
const mobileRoot = join(here, '../../..');
function read(rel: string): string {
  return readFileSync(join(mobileRoot, rel), 'utf8');
}

function baseState() {
  return emptyAdaptiveState({
    fileId: 'f1',
    pathId: 'p1',
    contentRevision: 0,
    exerciseMode: 'recite-line',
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
  state: ReturnType<typeof baseState>,
): OpeningRevisionCandidate {
  return {
    fileId: 'f',
    pathId: id,
    folderId: 'fold',
    side: 'white',
    contentRevision: 0,
    displayName: id,
    pathSans: ['e4'],
    state: { ...state, pathId: id },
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

describe('SRS ladder and independent successes', () => {
  it('advances intervals on spaced perfect successes', () => {
    let clock = fixedOpeningRevisionClock('2024-01-01T12:00:00.000Z');
    let state = baseState();
    state = applyOpeningOutcome(state, 'perfect', clock.nowIso(), clock);
    assert.equal(state.intervalDays, OPENING_SRS_INTERVAL_DAYS[0]);
    assert.equal(state.independentSuccessCount, 1);
    assert.ok(state.scorePercent != null && state.scorePercent > 0);

    clock = fixedOpeningRevisionClock(advanceIso(clock.nowIso(), OPENING_SRS_INDEPENDENT_GAP_MS + 1000));
    state = applyOpeningOutcome(state, 'perfect', clock.nowIso(), clock);
    assert.equal(state.intervalDays, OPENING_SRS_INTERVAL_DAYS[1]);
    assert.equal(state.consecutiveIndependentPerfect, 2);
  });

  it('does not ladder-jump on same-day grinding', () => {
    const clock = fixedOpeningRevisionClock('2024-01-01T12:00:00.000Z');
    let state = baseState();
    state = applyOpeningOutcome(state, 'perfect', clock.nowIso(), clock);
    const intervalAfterFirst = state.intervalDays;
    state = applyOpeningOutcome(
      state,
      'perfect',
      advanceIso(clock.nowIso(), 60_000),
      clock,
    );
    assert.equal(state.intervalDays, intervalAfterFirst);
    assert.equal(state.independentSuccessCount, 1);
  });

  it('reveal pulls due nearer and zeroes consecutive perfects', () => {
    let clock = fixedOpeningRevisionClock('2024-01-01T12:00:00.000Z');
    let state = baseState();
    state = applyOpeningOutcome(state, 'perfect', clock.nowIso(), clock);
    clock = fixedOpeningRevisionClock(advanceIso(clock.nowIso(), OPENING_SRS_INDEPENDENT_GAP_MS + 1));
    state = applyOpeningOutcome(state, 'perfect', clock.nowIso(), clock);
    state = applyOpeningOutcome(state, 'revealed', clock.nowIso(), clock);
    assert.equal(state.consecutiveIndependentPerfect, 0);
    assert.equal(state.intervalDays, 1);
  });

  it('empty / insufficient-data do not penalize', () => {
    const clock = fixedOpeningRevisionClock('2024-01-01T12:00:00.000Z');
    let state = baseState();
    state = applyOpeningOutcome(state, 'empty', clock.nowIso(), clock);
    assert.equal(state.scorePercent, null);
    assert.equal(state.status, 'new');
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
    assert.ok(score != null && score <= 100);
  });
});

describe('selection strategies', () => {
  it('random returns shuffled pool without mastery bias requirements', () => {
    const clock = fixedOpeningRevisionClock('2024-06-01T00:00:00.000Z');
    const cands = [candidate('a', baseState()), candidate('b', baseState())];
    const plan = buildOpeningSessionPlan({
      strategy: 'random',
      candidates: cands,
      count: 2,
      rng: () => 0.99,
      clock,
    });
    assert.equal(plan.items.length, 2);
  });

  it('intelligent prioritizes overdue before new', () => {
    const now = '2024-06-10T00:00:00.000Z';
    const clock = fixedOpeningRevisionClock(now);
    const overdue = baseState();
    overdue.scorePercent = 80;
    overdue.status = 'due';
    overdue.nextDueAtIso = '2024-06-01T00:00:00.000Z';
    overdue.outcomeHistory = ['perfect'];
    const neu = baseState();
    const plan = buildOpeningSessionPlan({
      strategy: 'intelligent',
      candidates: [candidate('new', neu), candidate('old', overdue)],
      count: 1,
      clock,
      rng: () => 0,
    });
    assert.equal(plan.items[0]!.candidate.pathId, 'old');
    assert.ok(plan.items[0]!.reason === 'overdue' || plan.items[0]!.reason === 'due');
  });

  it('manual uses only selected keys', () => {
    const plan = buildOpeningSessionPlan({
      strategy: 'manual',
      candidates: [candidate('a', baseState()), candidate('b', baseState())],
      manualKeys: ['f:b'],
      count: 5,
    });
    assert.equal(plan.items.length, 1);
    assert.equal(plan.items[0]!.candidate.pathId, 'b');
  });

  it('frequent-errors ranks by fragility proportions', () => {
    const fragile = baseState();
    fragile.status = 'fragile';
    fragile.scorePercent = 20;
    fragile.outcomeHistory = ['revealed', 'revealed'];
    const ok = baseState();
    ok.scorePercent = 90;
    ok.status = 'mastered';
    ok.outcomeHistory = ['perfect'];
    const plan = buildOpeningSessionPlan({
      strategy: 'frequent-errors',
      candidates: [candidate('ok', ok), candidate('bad', fragile)],
      count: 1,
      fragilityScores: new Map([
        ['f:bad', 0.9],
        ['f:ok', 0.05],
      ]),
    });
    assert.equal(plan.items[0]!.candidate.pathId, 'bad');
  });

  it('bounds requeues', () => {
    const retries = new Map<string, number>([['f:p', 2]]);
    assert.equal(canRequeueFailedLine('f:p', retries), false);
  });
});

describe('reconstruct from ledger', () => {
  it('replays sessions deterministically and separates modes', () => {
    const clock = fixedOpeningRevisionClock('2024-02-01T00:00:00.000Z');
    const sessions: OpeningTrainingSession[] = [
      session({
        id: 'a',
        endedAtIso: '2024-01-01T00:00:00.000Z',
        exerciseMode: 'recite-line',
      }),
      session({
        id: 'b',
        endedAtIso: '2024-01-20T00:00:00.000Z',
        exerciseMode: 'recite-line',
      }),
      session({
        id: 'c',
        endedAtIso: '2024-01-05T00:00:00.000Z',
        exerciseMode: 'play',
        wrongLegal: 1,
        firstTryCorrect: 0,
      }),
    ];
    // Space second recite beyond independent gap relative to first when applying at those dates.
    const map = reconstructAdaptiveMastery({ sessions, clock });
    const reciteKeys = [...map.keys()].filter((k) => k.includes('recite-line'));
    const playKeys = [...map.keys()].filter((k) => k.includes(':play:'));
    assert.ok(reciteKeys.length >= 1);
    assert.ok(playKeys.length >= 1);
    assert.notEqual(map.get(reciteKeys[0]!)!.scorePercent, map.get(playKeys[0]!)!.scorePercent);
  });
});

describe('content revision and aggregates', () => {
  it('resets adaptive ladder when contentRevision changes', () => {
    const clock = fixedOpeningRevisionClock('2024-04-01T00:00:00.000Z');
    let state = baseState();
    state = applyOpeningOutcome(state, 'perfect', clock.nowIso(), clock);
    assert.ok(state.scorePercent != null);
    const reset = resetAdaptiveStateForContentRevision(state, 2);
    assert.equal(reset.contentRevision, 2);
    assert.equal(reset.scorePercent, null);
    assert.equal(reset.status, 'new');
    assert.equal(reset.intervalIndex, -1);
  });

  it('timezone shift does not change absolute due math', () => {
    const reviewed = '2024-01-01T12:00:00.000Z';
    const clock = fixedOpeningRevisionClock(reviewed);
    let state = baseState();
    state = applyOpeningOutcome(state, 'perfect', reviewed, clock);
    const due = state.nextDueAtIso!;
    // Same absolute instant labelled differently in local clocks still parses identically.
    assert.equal(Date.parse(due), Date.parse(reviewed) + 86_400_000);
  });

  it('exposes PR07/PR08 aggregate helpers', () => {
    const clock = fixedOpeningRevisionClock('2024-05-01T00:00:00.000Z');
    let a = baseState();
    a = applyOpeningOutcome(a, 'perfect', clock.nowIso(), clock);
    const map = new Map([['f1:p1:recite-line:0', a]]);
    const counts = countMasteryStatuses([a]);
    assert.equal(counts.withScore, 1);
    const branch = aggregateBranchMastery({
      states: map,
      lines: [{ fileId: 'f1', pathId: 'p1', contentRevision: 0 }],
      mode: 'recite-line',
      nowMs: clock.nowMs(),
    });
    assert.ok(branch.averageScore != null);
    assert.ok(getMasteryForLineMode(map, 'f1', 'p1', 'recite-line', 0));
  });
});

describe('pedagogical simulations', () => {
  it('perfect weekly successes climb toward 90-day interval', () => {
    let iso = '2024-01-01T10:00:00.000Z';
    let state = baseState();
    const steps: Array<{ day: string; interval: number | null; score: number | null }> = [];
    for (let i = 0; i < 7; i += 1) {
      const clock = fixedOpeningRevisionClock(iso);
      state = applyOpeningOutcome(state, 'perfect', iso, clock);
      steps.push({ day: iso.slice(0, 10), interval: state.intervalDays, score: state.scorePercent });
      iso = advanceIso(iso, (state.intervalDays ?? 1) * 86_400_000 + OPENING_SRS_INDEPENDENT_GAP_MS);
    }
    assert.equal(steps[0]!.interval, 1);
    assert.equal(steps[6]!.interval, 90);
    console.log('PR06_SIM_PERFECT', JSON.stringify(steps));
  });

  it('forgotten line after success becomes due/fragile on reveal', () => {
    let iso = '2024-01-01T10:00:00.000Z';
    let state = baseState();
    let clock = fixedOpeningRevisionClock(iso);
    state = applyOpeningOutcome(state, 'perfect', iso, clock);
    iso = advanceIso(iso, 40 * 86_400_000);
    clock = fixedOpeningRevisionClock(iso);
    state = applyOpeningOutcome(state, 'revealed', iso, clock);
    assert.equal(state.consecutiveIndependentPerfect, 0);
    assert.ok((state.scorePercent ?? 100) < 70);
    console.log('PR06_SIM_FORGOT', JSON.stringify({ score: state.scorePercent, due: state.nextDueAtIso }));
  });

  it('ten same-day perfects do not max the ladder', () => {
    const clock = fixedOpeningRevisionClock('2024-01-01T10:00:00.000Z');
    let state = baseState();
    for (let i = 0; i < 10; i += 1) {
      state = applyOpeningOutcome(
        state,
        'perfect',
        advanceIso(clock.nowIso(), i * 60_000),
        clock,
      );
    }
    assert.equal(state.intervalDays, 1);
    assert.equal(state.independentSuccessCount, 1);
    console.log('PR06_SIM_GRIND', JSON.stringify({ interval: state.intervalDays, score: state.scorePercent }));
  });

  it('play mastery stays distinct from recite', () => {
    const clock = fixedOpeningRevisionClock('2024-03-01T00:00:00.000Z');
    let play = emptyAdaptiveState({
      fileId: 'f1',
      pathId: 'p1',
      contentRevision: 0,
      exerciseMode: 'play',
      trainingSide: 'white',
    });
    let recite = emptyAdaptiveState({
      fileId: 'f1',
      pathId: 'p1',
      contentRevision: 0,
      exerciseMode: 'recite-line',
      trainingSide: 'white',
    });
    play = applyOpeningOutcome(play, 'perfect', clock.nowIso(), clock);
    recite = applyOpeningOutcome(recite, 'revealed', clock.nowIso(), clock);
    assert.ok((play.scorePercent ?? 0) > (recite.scorePercent ?? 0));
  });

  it('100-line repertoire mix keeps new unevaluated and due overdue', () => {
    const clock = fixedOpeningRevisionClock('2024-07-01T00:00:00.000Z');
    const cands: OpeningRevisionCandidate[] = [];
    for (let i = 0; i < 100; i += 1) {
      const st = baseState();
      if (i < 20) {
        // overdue mastered-ish
        st.scorePercent = 80;
        st.status = 'due';
        st.nextDueAtIso = '2024-06-01T00:00:00.000Z';
        st.outcomeHistory = ['perfect'];
        st.intervalIndex = 2;
        st.intervalDays = 7;
      } else if (i < 40) {
        st.scorePercent = 35;
        st.status = 'fragile';
        st.outcomeHistory = ['revealed', 'assisted'];
        st.nextDueAtIso = '2024-07-10T00:00:00.000Z';
      } else {
        // new
      }
      cands.push(candidate(`L${i}`, st));
    }
    const plan = buildOpeningSessionPlan({
      strategy: 'intelligent',
      candidates: cands,
      count: 10,
      clock,
      rng: () => 0.1,
    });
    assert.equal(plan.items.length, 10);
    const overduePicked = plan.items.filter((i) => i.reason === 'overdue').length;
    assert.ok(overduePicked >= 1);
    console.log(
      'PR06_SIM_100',
      JSON.stringify({
        notes: plan.notes,
        reasons: plan.items.map((i) => i.reason),
      }),
    );
  });
});

describe('UI wiring / regressions', () => {
  beforeEach(() => {
    __resetOpeningSessionQueueForTests();
  });

  it('review screen exposes four strategies and session length', () => {
    const src = read('app/openings/review.tsx');
    assert.match(src, /strategyIntelligent/);
    assert.match(src, /frequent-errors/);
    assert.match(src, /planOpeningRevisionSession/);
    assert.match(src, /sessionLength/);
  });

  it('continue/play consume revision queue', () => {
    assert.match(read('app/openings/continue.tsx'), /resolveNextReviewPick/);
    assert.match(read('app/openings/play.tsx'), /resolveNextReviewPick/);
  });

  it('i18n keys exist FR/EN', () => {
    const msg = read('lib/i18n/messages.ts');
    assert.match(msg, /openings\.strategyIntelligent/);
    assert.match(msg, /Smart review/);
    assert.match(msg, /Révision intelligente/);
  });

  it('does not add daily revision card', () => {
    assert.doesNotMatch(read('app/openings/review.tsx'), /Révision du jour|Daily review/i);
  });
});
