import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { buildOpeningLineIdentity } from '../../openingStats/identity.ts';
import { INSERT_SCORE_EVENT, SCORE_SCHEMA, UPSERT_SCORE_RESULT } from '../schema.ts';
import { projectScores, scorePeriod, type ScoreEvent, type ScoreSummary } from '../score.ts';

/**
 * Node micro-benchmarks for score projection sizes.
 * These are not Android measurements — document separately for Pixel/vc29.
 */
function makeEvents(count: number, lines: number): ScoreEvent[] {
  const events: ScoreEvent[] = [];
  for (let i = 0; i < count; i += 1) {
    const lineIndex = i % lines;
    const line = buildOpeningLineIdentity({
      fileId: `file-${lineIndex % Math.max(1, Math.floor(lines / 10))}`,
      pathId: `path-${lineIndex}`,
      contentRevision: 1,
    });
    const episodeId = `ep-${i}`;
    const attemptId = `at-${i}`;
    const at = 1_700_000_000_000 + i * 1000;
    events.push({
      episodeId, attemptId, sequence: 0, rulesVersion: 1, at, mode: i % 2 ? 'play' : 'recite',
      line, kind: 'knowledge', knowledge: lineIndex % 5 === 0 ? 'acquired' : 'learning',
      srsDue: lineIndex % 5 === 0 ? i % 3 !== 0 : true,
    });
    events.push({
      episodeId, attemptId, sequence: 1, rulesVersion: 1, at: at + 1, mode: i % 2 ? 'play' : 'recite',
      line, kind: 'complete',
      completion: { credit: 'full', expectedPlies: 8, observedPlies: 8, contentRevision: 1 },
    });
  }
  return events;
}

function time(label: string, fn: () => void) {
  const start = performance.now();
  fn();
  const ms = performance.now() - start;
  return { label, ms };
}

test('projects 10k and 100k events with indexed SQLite summary writes', () => {
  const cases = [
    { lines: 100, events: 1_000 },
    { lines: 1_000, events: 10_000 },
    { lines: 5_000, events: 10_000 },
    { lines: 5_000, events: 100_000, skipSqliteInsert: true },
  ] as const;
  const report: { label: string; ms: number; results: number }[] = [];
  for (const fixture of cases) {
    const { lines, events: eventCount } = fixture;
    const events = makeEvents(eventCount, lines);
    let results: ScoreSummary[] = [];
    const projected = time(`project ${eventCount} events / ${lines} lines`, () => {
      results = projectScores(events).map(({ attempts, ...summary }) => summary);
    });
    report.push({ ...projected, results: results.length });
    assert.ok(results.length > 0);
    assert.ok(projected.ms < 30_000, projected.label);
    if ('skipSqliteInsert' in fixture && fixture.skipSqliteInsert) {
      const hubMem = time('hub period from in-memory summaries', () => {
        scorePeriod(results, results[0]?.accountedAt ?? 0, results.at(-1)?.accountedAt ?? 0);
      });
      report.push({ ...hubMem, results: results.length });
      assert.ok(hubMem.ms < 5_000, hubMem.label);
      continue;
    }
    const db = new DatabaseSync(':memory:');
    db.exec(SCORE_SCHEMA);
    const insert = db.prepare(INSERT_SCORE_EVENT);
    const writeEvents = time(`sqlite insert ${eventCount} events`, () => {
      db.exec('BEGIN');
      for (const e of events) {
        insert.run(
          e.attemptId, e.sequence, e.episodeId, e.line?.fileId ?? null, e.line?.pathId ?? null,
          e.at, e.mode, JSON.stringify(e),
        );
      }
      db.exec('COMMIT');
    });
    const upsert = db.prepare(UPSERT_SCORE_RESULT);
    const writeResults = time(`sqlite upsert ${results.length} summaries`, () => {
      db.exec('BEGIN');
      for (const result of results) {
        upsert.run(
          result.id, result.episodeId, result.line.fileId, result.line.pathId,
          result.accountedAt, result.endedAt, result.mode, JSON.stringify(result),
        );
      }
      db.exec('COMMIT');
    });
    const hub = time('hub period read from summaries', () => {
      const rows = db.prepare('SELECT payload FROM score_results ORDER BY accounted_at').all()
        .map(row => JSON.parse(String(row.payload)) as ScoreSummary);
      scorePeriod(rows, rows[0]?.accountedAt ?? 0, rows.at(-1)?.accountedAt ?? 0);
    });
    report.push(
      { ...writeEvents, results: results.length },
      { ...writeResults, results: results.length },
      { ...hub, results: results.length },
    );
    assert.ok(hub.ms < 5_000, hub.label);
    db.close();
  }
  // eslint-disable-next-line no-console
  console.log(JSON.stringify({ platform: 'node', benches: report }, null, 2));
});
