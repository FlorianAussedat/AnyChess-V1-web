import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { buildOpeningLineIdentity } from '../../openingStats/identity.ts';
import { ExpoOpeningsSqlDatabase } from '../../openingsSqlite/ExpoOpeningsSqlDatabase.ts';
import type { SqlValue } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { OPENING_SRS_INDEPENDENT_GAP_MS } from '../../openingRevision/config.ts';
import { INSERT_SCORE_EVENT, SCORE_SCHEMA } from '../schema.ts';
import { appendScoreEvent, loadScore, rebuildScoreProjection } from '../store.ts';
import { projectScores, scorePeriod, type ScoreEvent, type ScoreSummary } from '../score.ts';

function mockAdapter(sqlite: DatabaseSync) {
  let depth = 0;
  return {
    async exec(sql: string) { sqlite.exec(sql); },
    async run(sql: string, params: readonly SqlValue[] = []) {
      sqlite.prepare(sql).run(...params);
    },
    async getAll(sql: string, params: readonly SqlValue[] = []) {
      return sqlite.prepare(sql).all(...params);
    },
    async getFirst(sql: string, params: readonly SqlValue[] = []) {
      return sqlite.prepare(sql).get(...params) ?? null;
    },
    async withTransaction<T>(fn: (tx: unknown) => Promise<T>) {
      if (depth === 0) sqlite.exec('BEGIN');
      depth += 1;
      try {
        const result = await fn(this);
        depth -= 1;
        if (depth === 0) sqlite.exec('COMMIT');
        return result;
      } catch (error) {
        depth -= 1;
        if (depth === 0) sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  };
}

function seedEvents(count: number, lines: number): ScoreEvent[] {
  const events: ScoreEvent[] = [];
  for (let i = 0; i < count; i += 1) {
    const lineIndex = i % lines;
    const line = buildOpeningLineIdentity({
      fileId: `file-${lineIndex % Math.max(1, Math.floor(lines / 10) || 1)}`,
      pathId: `path-${lineIndex}`,
      contentRevision: 1,
    });
    const episodeId = `ep-${i}`;
    const attemptId = `at-${i}`;
    const at = 1_700_000_000_000 + i * OPENING_SRS_INDEPENDENT_GAP_MS;
    events.push({
      episodeId, attemptId, sequence: 0, rulesVersion: 1, at, mode: i % 2 ? 'play' : 'recite',
      line, kind: 'knowledge', knowledge: 'learning', srsDue: true,
    });
    events.push({
      episodeId, attemptId, sequence: 1, rulesVersion: 1, at: at + 1, mode: i % 2 ? 'play' : 'recite',
      line, kind: 'complete',
      completion: { credit: 'full', expectedPlies: 8, observedPlies: 8, contentRevision: 1 },
    });
  }
  return events;
}

test('pipeline append/flush/load on a populated journal stays line-local', async t => {
  const report: { label: string; ms: number; results?: number }[] = [];
  for (const size of [1_000, 10_000, 100_000] as const) {
    const sqlite = new DatabaseSync(':memory:');
    sqlite.exec(SCORE_SCHEMA);
    const events = seedEvents(size, Math.min(size, 5_000));
    const insert = sqlite.prepare(INSERT_SCORE_EVENT);
    sqlite.exec('BEGIN');
    for (const e of events) {
      insert.run(
        e.attemptId, e.sequence, e.episodeId, e.line?.fileId ?? null, e.line?.pathId ?? null,
        e.at, e.mode, JSON.stringify(e),
      );
    }
    sqlite.exec('COMMIT');

    t.mock.method(ExpoOpeningsSqlDatabase, 'open', async () =>
      mockAdapter(sqlite) as unknown as ExpoOpeningsSqlDatabase);
    const owner = `bench-${size}-${Date.now()}`;
    const rebuiltAt = performance.now();
    await rebuildScoreProjection(owner);
    report.push({
      label: `rebuildScoreProjection ${size} episodes (${events.length} events)`,
      ms: performance.now() - rebuiltAt,
      results: size,
    });

    const before = await loadScore(undefined, owner);
    const untouched = before.results.find(r => r.line.pathId === 'path-1');
    assert.ok(untouched);
    const untouchedPayload = String(sqlite.prepare(
      `SELECT payload FROM score_results WHERE path_id = ?`,
    ).get(untouched.line.pathId)?.payload);

    const probeLine = buildOpeningLineIdentity({ fileId: 'probe', pathId: 'probe-line', contentRevision: 1 });
    const appendStart = performance.now();
    await appendScoreEvent({
      episodeId: `probe-${size}`, attemptId: `probe-${size}`, sequence: 0, rulesVersion: 1,
      at: Date.now(), mode: 'play', line: probeLine, kind: 'wrong',
    }, owner);
    report.push({
      label: `appendScoreEvent+flush on ${size}-episode journal`,
      ms: performance.now() - appendStart,
      results: before.results.length,
    });

    const hubStart = performance.now();
    await loadScore(undefined, owner);
    report.push({
      label: `loadScore hub after append (${size})`,
      ms: performance.now() - hubStart,
      results: before.results.length,
    });

    const afterPayload = String(sqlite.prepare(
      `SELECT payload FROM score_results WHERE path_id = ?`,
    ).get(untouched.line.pathId)?.payload);
    assert.equal(afterPayload, untouchedPayload, `other line rewritten at size ${size}`);
    const probeRows = sqlite.prepare(
      `SELECT COUNT(*) AS n FROM score_results WHERE path_id = ?`,
    ).get(probeLine.pathId) as { n: number };
    assert.equal(probeRows.n, 1);
    sqlite.close();
    t.mock.reset();
  }

  const projectStart = performance.now();
  const bulk = seedEvents(100_000, 5_000);
  projectScores(bulk);
  report.push({ label: 'projectScores 100k events / 5k lines', ms: performance.now() - projectStart });
  const summaries = projectScores(bulk.slice(0, 2_000)).map(({ attempts, ...s }) => s as ScoreSummary);
  const periodStart = performance.now();
  scorePeriod(summaries, summaries[0]!.accountedAt, summaries.at(-1)!.accountedAt);
  report.push({ label: 'scorePeriod 1k summaries', ms: performance.now() - periodStart });

  // eslint-disable-next-line no-console
  console.log(JSON.stringify({
    platform: 'node',
    note: 'Real appendScoreEvent/flushScore/loadScore/rebuildScoreProjection via Expo adapter mock + node:sqlite. Not Android.',
    scorePresentationCost:
      'scorePresentation still loads openingStatsStore.loadAll then filters to the line before pedagogy/SRS projection.',
    benches: report,
  }, null, 2));

  for (const row of report) {
    if (row.label.startsWith('appendScoreEvent')) assert.ok(row.ms < 5_000, row.label);
  }
});
