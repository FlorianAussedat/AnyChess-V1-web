/**
 * Volume / perf smoke: build visual history + calendar on a large synthetic ledger.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildActivityYear } from '../activityCalendar.ts';
import { buildVisualExerciseHistory } from '../visualExerciseHistory.ts';
import type {
  OpeningMoveAttemptEvent,
  OpeningTrainingSession,
} from '../../openingStats/types.ts';

function makeSessions(n: number, startMs: number): OpeningTrainingSession[] {
  const out: OpeningTrainingSession[] = [];
  for (let i = 0; i < n; i += 1) {
    const at = startMs + i * 3_600_000;
    const perfect = i % 10 === 0;
    out.push({
      id: `s${i}`,
      exerciseMode: i % 2 === 0 ? 'play' : 'recite-line',
      trainingSide: 'white',
      status: 'completed',
      startedAtIso: new Date(at).toISOString(),
      endedAtIso: new Date(at + 60_000).toISOString(),
      activeDurationMs: 60_000,
      lineIds: [`p${i % 200}`],
      fileIds: ['f1'],
      expectedUserMoves: 8,
      presentedUserMoves: 8,
      resolvedUserMoves: 8,
      firstTryCorrect: perfect ? 8 : 5,
      autonomousCorrect: perfect ? 8 : 5,
      assistedCorrect: perfect ? 0 : 1,
      wrongLegal: perfect ? 0 : 1,
      technicalErrors: 0,
      hintsUsed: perfect ? 0 : 1,
      revealedCount: 0,
      eventIds: [],
    });
  }
  return out;
}

describe('visual history volume / perf', () => {
  it('builds history + year calendar for ~2k sessions under 500ms', () => {
    const startMs = Date.parse('2023-01-01T12:00:00.000Z');
    const sessions = makeSessions(2000, startMs);
    const events: OpeningMoveAttemptEvent[] = [];
    const lineMeta = new Map(
      Array.from({ length: 200 }, (_, i) => [
        `f1:p${i}`,
        { displayName: `L${i}`, folderName: 'Vol', side: 'white' as const },
      ]),
    );
    const t0 = Date.now();
    const history = buildVisualExerciseHistory({
      sessions,
      events,
      lineMeta,
      limit: 20,
    });
    const year = buildActivityYear({
      sessions,
      events,
      year: 2023,
      nowMs: Date.parse('2023-12-31T23:00:00.000Z'),
    });
    const ms = Date.now() - t0;
    assert.equal(history.total, 20);
    assert.ok(year.days.length >= 365);
    assert.ok(ms < 500, `expected <500ms, got ${ms}ms`);
  });
});
