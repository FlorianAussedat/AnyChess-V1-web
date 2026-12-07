/**
 * Lot 05 — Mon entraînement programme builder tests.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  assignExclusiveBucket,
  buildDueSchedule,
  buildIntelligentTrainingProgramme,
} from '../buildProgramme.ts';
import { reasonFromSelection, trainingReasonMessageKey } from '../reasonCodes.ts';
import { emptyAdaptiveState } from '../../openingRevision/score.ts';
import type { OpeningRevisionCandidate } from '../../openingRevision/types.ts';
import type { OpeningMoveAttemptEvent } from '../../openingStats/types.ts';
import { fixedOpeningRevisionClock } from '../../openingRevision/clock.ts';

function candidate(partial: {
  fileId: string;
  pathId: string;
  folderId?: string;
  status?: OpeningRevisionCandidate['state']['status'];
  nextDueAtIso?: string | null;
  scorePercent?: number | null;
  outcomeHistory?: OpeningRevisionCandidate['state']['outcomeHistory'];
}): OpeningRevisionCandidate {
  const state = emptyAdaptiveState({
    fileId: partial.fileId,
    pathId: partial.pathId,
    contentRevision: 1,
    exerciseMode: 'play',
    trainingSide: 'white',
  });
  state.status = partial.status ?? 'new';
  state.nextDueAtIso = partial.nextDueAtIso ?? null;
  state.scorePercent = partial.scorePercent === undefined ? null : partial.scorePercent;
  state.outcomeHistory = partial.outcomeHistory ?? [];
  return {
    fileId: partial.fileId,
    pathId: partial.pathId,
    folderId: partial.folderId ?? 'folder-a',
    side: 'white',
    contentRevision: 1,
    displayName: partial.pathId,
    pathSans: ['e4', 'e5'],
    state,
  };
}

describe('Lot 05 intelligent training programme', () => {
  it('maps selection reasons to structured codes', () => {
    assert.equal(reasonFromSelection('due').code, 'due-today');
    assert.equal(reasonFromSelection('overdue', { daysOverdue: 2 }).days, 2);
    assert.equal(trainingReasonMessageKey('fragile'), 'openings.trainReason.fragile');
  });

  it('exclusive buckets never double-count a due+fragile line', () => {
    const now = Date.parse('2026-06-01T12:00:00.000Z');
    const dueFragile = candidate({
      fileId: 'f1',
      pathId: 'p1',
      status: 'due',
      nextDueAtIso: '2026-05-28T12:00:00.000Z',
      scorePercent: 40,
      outcomeHistory: ['assisted', 'assisted'],
    });
    // status due wins over frequent-errors set
    assert.equal(assignExclusiveBucket(dueFragile, now, new Set(['f1:p1'])), 'toReview');
  });

  it('builds programme with overdue recommendation reason from engine', () => {
    const nowIso = '2026-06-10T12:00:00.000Z';
    const clock = fixedOpeningRevisionClock(nowIso);
    const overdue = candidate({
      fileId: 'f',
      pathId: 'maroczy',
      status: 'due',
      nextDueAtIso: '2026-06-08T12:00:00.000Z',
      scorePercent: 55,
      outcomeHistory: ['perfect'],
    });
    const neu = candidate({
      fileId: 'f',
      pathId: 'new',
      status: 'new',
      scorePercent: null,
    });
    const programme = buildIntelligentTrainingProgramme({
      candidates: [overdue, neu],
      events: [],
      clock,
      rng: () => 0.1,
      folderNames: new Map([['folder-a', 'Sicilienne']]),
    });
    assert.ok(programme.exclusive.toReview >= 1);
    assert.ok(programme.recommendations.length >= 1);
    const top = programme.recommendations[0]!;
    assert.ok(
      top.reason.code === 'overdue-days' || top.reason.code === 'due-today',
      top.reason.code,
    );
    assert.equal(programme.plan.strategy, 'intelligent');
    assert.ok(programme.notes.includes('free-length'));
  });

  it('schedule places dues on local calendar offsets without inventing missing dues', () => {
    const now = Date.parse('2026-06-01T15:00:00.000Z');
    const today = candidate({
      fileId: 'f',
      pathId: 'a',
      status: 'due',
      nextDueAtIso: new Date(now).toISOString(),
      scorePercent: 50,
      outcomeHistory: ['perfect'],
    });
    const noDue = candidate({ fileId: 'f', pathId: 'b', status: 'new' });
    const schedule = buildDueSchedule([today, noDue], now, 7);
    assert.equal(schedule.length, 7);
    assert.equal(schedule[0]!.count, 1);
    assert.equal(
      schedule.slice(1).reduce((n, d) => n + d.count, 0),
      0,
    );
  });

  it('empty pool and no-due notes are surfaced', () => {
    const programme = buildIntelligentTrainingProgramme({
      candidates: [],
      events: [] as OpeningMoveAttemptEvent[],
      noActivation: true,
    });
    assert.equal(programme.emptyPool, true);
    assert.equal(programme.noActivation, true);
  });

  it('unbalanced repertoire still surfaces overdue outside the dominant folder', () => {
    const nowIso = '2026-07-01T12:00:00.000Z';
    const clock = fixedOpeningRevisionClock(nowIso);
    const maroczy = Array.from({ length: 40 }, (_, i) =>
      candidate({
        fileId: 'maroczy',
        pathId: `m${i}`,
        folderId: 'folder-maroczy',
        status: 'learning',
        scorePercent: 70,
        nextDueAtIso: '2026-08-01T12:00:00.000Z',
        outcomeHistory: ['perfect'],
      }),
    );
    const frenchOverdue = candidate({
      fileId: 'french',
      pathId: 'advance',
      folderId: 'folder-french',
      status: 'due',
      scorePercent: 35,
      nextDueAtIso: '2026-06-20T12:00:00.000Z',
      outcomeHistory: ['assisted', 'perfect'],
    });
    const programme = buildIntelligentTrainingProgramme({
      candidates: [...maroczy, frenchOverdue],
      events: [],
      clock,
      rng: () => 0.01,
      folderNames: new Map([
        ['folder-maroczy', 'Maróczy'],
        ['folder-french', 'Défense française'],
      ]),
      recommendationLimit: 5,
    });
    assert.ok(
      programme.recommendations.some((r) => r.folderId === 'folder-french'),
      'overdue French must appear despite Maróczy volume',
    );
  });

  it('scope filter white/black keeps perimeter consistent', () => {
    const white = candidate({ fileId: 'fw', pathId: 'pw', status: 'due', nextDueAtIso: '2020-01-01T00:00:00.000Z', scorePercent: 10, outcomeHistory: ['perfect'] });
    white.side = 'white';
    const black = candidate({ fileId: 'fb', pathId: 'pb', status: 'due', nextDueAtIso: '2020-01-01T00:00:00.000Z', scorePercent: 10, outcomeHistory: ['perfect'] });
    black.side = 'black';
    black.folderId = 'folder-b';
    const programme = buildIntelligentTrainingProgramme({
      candidates: [white, black],
      events: [],
      scope: { side: 'black' },
      clock: fixedOpeningRevisionClock('2026-01-01T00:00:00.000Z'),
      rng: () => 0,
    });
    assert.ok(programme.recommendations.every((r) => r.side === 'black'));
    assert.equal(programme.exclusive.toReview, 1);
  });
});
