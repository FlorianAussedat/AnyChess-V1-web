import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildOpeningLineIdentity } from '../../openingStats/identity.ts';
import { FIND_SCORE_EPISODE, INSERT_SCORE_EVENT, SCORE_SCHEMA } from '../schema.ts';
import { projectScores, revisionDelta, scorePeriod, scoreQuality, type ScoreEvent } from '../score.ts';

const line = buildOpeningLineIdentity({ fileId: 'one', pathId: 'same-path', contentRevision: 2 });
const other = buildOpeningLineIdentity({ fileId: 'two', pathId: 'same-path', contentRevision: 2 });

function event(sequence: number, kind: ScoreEvent['kind'], overrides: Partial<ScoreEvent> = {}): ScoreEvent {
  return { episodeId: 'episode', rulesVersion: 1, attemptId: 'attempt', sequence, at: 1000 + sequence,
    mode: 'recite', line, kind, ...overrides };
}

const proof = { credit: 'full', expectedPlies: 10, observedPlies: 10, contentRevision: 2 } as const;

test('contractual score table and interruption penalties', () => {
  const rows = [
    [0, 0, false, 10, 1, 0], [1, 0, false, 7, -2, -3], [2, 0, false, 4, -5, -6],
    [3, 0, false, 1, -8, -9], [4, 0, false, -2, -10, -10], [0, 1, false, 8, -1, -2],
    [0, 2, false, 6, -3, -4], [1, 1, false, 5, -4, -5], [2, 2, false, 0, -9, -10],
    [0, 0, true, -10, -10, -10],
  ] as const;
  for (const [wrong, hint, reveal, fresh, acquired, incomplete] of rows) {
    assert.equal(revisionDelta(10, wrong, hint, reveal), fresh);
    assert.equal(revisionDelta(1, wrong, hint, reveal), acquired);
    assert.equal(revisionDelta(0, wrong, hint, reveal), incomplete);
  }
});

test('a replay keeps existing penalties and only one bonus with the first knowledge snapshot', () => {
  const events = [
    event(0, 'start'),
    event(1, 'knowledge', { knowledge: 'acquired' }),
    event(2, 'wrong'), event(3, 'wrong'), event(4, 'wrong'),
    event(5, 'complete', { completion: proof }),
    event(0, 'start', { at: 1010, attemptId: 'retry' }),
    event(1, 'knowledge', { at: 1010, attemptId: 'retry', knowledge: 'consolidate' }),
    event(2, 'complete', { at: 1012, attemptId: 'retry', completion: proof }),
  ];
  const [result] = projectScores(events);
  assert.equal(result?.wrong, 3);
  assert.equal(result?.bonus, 1);
  assert.equal(result?.delta, -8);
  assert.deepEqual(projectScores([...events, ...events].reverse()), [result]);
});

test('interrupted, partial, ambiguous and cross-file events stay isolated', () => {
  const results = projectScores([
    event(0, 'start'),
    event(1, 'knowledge', { knowledge: 'learning' }),
    event(2, 'hint'), event(3, 'hint'), event(4, 'wrong', { line: other }),
    event(5, 'wrong', { line: null }),
    event(6, 'complete', { completion: { ...proof, observedPlies: 2 } }),
    event(7, 'complete', { line: other, completion: { ...proof, credit: 'partial-from-join' } }),
  ]);
  assert.equal(results.length, 2);
  assert.equal(results[0]?.completed, false);
  assert.equal(results[0]?.delta, -4);
  assert.equal(results[1]?.delta, -3);
  assert.equal(results[1]?.eligible, false);
});

test('a reveal survives SQLite reopening, duplicate import and a subsequent successful retry', () => {
  const root = mkdtempSync(join(tmpdir(), 'anychess-score-'));
  try {
    const filename = join(root, 'score.db');
    const initial = [event(0, 'start'), event(1, 'knowledge', { knowledge: 'learning' }),
      event(2, 'hint'), event(3, 'reveal')];
    const retry = event(0, 'complete', { at: 1010, attemptId: 'retry', completion: proof });
    const insert = (db: DatabaseSync, e: ScoreEvent) => db.prepare(INSERT_SCORE_EVENT).run(
      e.attemptId, e.sequence, e.episodeId, e.line?.fileId ?? null,
      e.line?.pathId ?? null, e.at, e.mode, JSON.stringify(e),
    );
    let db = new DatabaseSync(filename);
    db.exec(SCORE_SCHEMA);
    for (const e of initial) insert(db, e);
    db.close();
    db = new DatabaseSync(filename);
    const read = () => projectScores(db.prepare('SELECT payload FROM score_events').all()
      .map(row => JSON.parse(String(row.payload)) as ScoreEvent));
    const find = () => db.prepare(FIND_SCORE_EPISODE).get('one', 'same-path', 2, 2000, 'recite');
    assert.equal(find()?.episode_id, 'episode');
    assert.equal(read()[0]?.completed, false);
    assert.equal(read()[0]?.delta, -10);
    for (const e of [retry, ...initial].reverse()) insert(db, e);
    assert.equal(read()[0]?.completed, true);
    assert.equal(read()[0]?.delta, -10);
    assert.equal(read()[0]?.hints, 1);
    insert(db, event(4, 'leave'));
    assert.equal(find(), undefined);
    assert.equal(db.prepare(FIND_SCORE_EPISODE).get('one', 'same-path', 2, 1000, 'play')?.episode_id, 'episode');
    assert.equal(read()[0]?.delta, -10);
    db.close();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the chart includes the true opening balance and preserves a negative crossing', () => {
  const results = projectScores([
    event(0, 'complete', { completion: proof, knowledge: 'learning' }),
    event(0, 'reveal', { at: 2000, episodeId: 'second', attemptId: 'second', mode: 'play' }),
    event(0, 'wrong', { at: 2100, episodeId: 'third', attemptId: 'third' }),
  ]);
  const period = scorePeriod(results, 1999, 2200);
  assert.deepEqual(period.points.map(p => p.balance), [10, 0, -3, -3]);
  assert.equal(period.change, -13);
  assert.equal(period.record, 10);
});

test('one exercise is classified once, with reveal and help taking priority', () => {
  const results = projectScores([
    event(0, 'wrong'),
    event(1, 'hint'),
    event(2, 'complete', { completion: proof, knowledge: 'learning' }),
    event(3, 'reveal', { line: other, mode: 'play' }),
    event(0, 'reveal', { at: 1010, episodeId: 'interrupted', attemptId: 'interrupted' }),
  ]);
  const quality = scoreQuality(results);
  assert.equal(quality.ended, 1);
  assert.equal(quality.revealed, 1);
  assert.equal(quality.corrected + quality.assisted + quality.perfect, 0);
  assert.equal(quality.interruptions, 1);
  assert.equal(quality.reveals, 2);
  assert.equal(scoreQuality(results, 'recite').revealed, 1);
  assert.equal(scoreQuality(results, 'play').revealed, 0);
});

test('a completed Play presentation with withheld credit retains its penalty and earns no bonus', () => {
  const [result] = projectScores([
    event(0, 'start', { mode: 'play' }),
    event(1, 'knowledge', { mode: 'play', knowledge: 'learning' }),
    event(2, 'wrong', { mode: 'play' }),
    event(3, 'complete', { mode: 'play', completion: { ...proof, credit: 'withheld' } }),
  ]);
  assert.equal(result?.completed, true);
  assert.equal(result?.bonus, 0);
  assert.equal(result?.delta, -3);
});
