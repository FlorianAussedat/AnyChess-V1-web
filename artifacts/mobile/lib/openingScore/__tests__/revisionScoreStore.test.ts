import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { buildOpeningLineIdentity } from '../../openingStats/identity.ts';
import { ExpoOpeningsSqlDatabase } from '../../openingsSqlite/ExpoOpeningsSqlDatabase.ts';
import type { SqlValue } from '../../openingsSqlite/OpeningsSqlDatabase.ts';
import { defaultKeyValueStorage } from '../../storage/AsyncKeyValueStorage.ts';
import { appendScoreEvent, flushScore, loadScore } from '../store.ts';
import type { ScoreEvent } from '../score.ts';

function mockAdapter(sqlite: DatabaseSync, options?: { failWrites?: () => boolean; failAfterMeta?: () => boolean }) {
  let depth = 0;
  return {
    async exec(sql: string) { sqlite.exec(sql); },
    async run(sql: string, params: readonly SqlValue[] = []) {
      if (options?.failWrites?.()) throw new Error('SQLITE_FULL');
      if (options?.failAfterMeta?.() && /INSERT OR REPLACE INTO score_results/.test(sql)) {
        throw new Error('projection_interrupted');
      }
      sqlite.prepare(sql).run(...params);
    },
    async getAll(sql: string, params: readonly SqlValue[] = []) {
      return sqlite.prepare(sql).all(...params);
    },
    async getFirst(sql: string, params: readonly SqlValue[] = []) {
      return sqlite.prepare(sql).get(...params) ?? null;
    },
    async withTransaction<T>(fn: () => Promise<T>) {
      if (depth === 0) sqlite.exec('BEGIN');
      depth += 1;
      try {
        const result = await fn();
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

test('the journal survives a failed SQLite write while shared AsyncStorage refuses writes', async t => {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  const rejectAsyncStorage = t.mock.method(defaultKeyValueStorage, 'setItem', async () => {
    throw new Error('local_quota');
  });
  let fail = true;
  const adapter = mockAdapter(sqlite, { failWrites: () => fail });
  t.mock.method(ExpoOpeningsSqlDatabase, 'open', async () => adapter as unknown as ExpoOpeningsSqlDatabase);
  const owner = `quota-test-${Date.now()}`;
  const e: ScoreEvent = {
    episodeId: 'test-episode', attemptId: 'test-attempt', sequence: 0, rulesVersion: 1,
    at: Date.now(), mode: 'play', kind: 'wrong',
    line: buildOpeningLineIdentity({ fileId: 'opening', pathId: 'line' }),
  };

  await assert.rejects(appendScoreEvent(e, owner), /SQLITE_FULL/);
  const before = await loadScore(undefined, owner);
  assert.equal(before.unconfirmed, true);
  assert.deepEqual(before.results, []);

  fail = false;
  await flushScore(owner);
  await appendScoreEvent(e, owner);
  const after = await loadScore(undefined, owner);
  assert.equal(after.unconfirmed, false);
  assert.equal(after.results.length, 1);
  assert.equal(after.results[0]?.delta, -3);
  assert.equal(rejectAsyncStorage.mock.callCount(), 0);
});

test('incremental flush rewrites only the touched line and rolls back a mid-projection failure', async t => {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  let interruptProjection = false;
  const adapter = mockAdapter(sqlite, { failAfterMeta: () => interruptProjection });
  t.mock.method(ExpoOpeningsSqlDatabase, 'open', async () => adapter as unknown as ExpoOpeningsSqlDatabase);
  const owner = `incr-${Date.now()}`;
  const alpha = buildOpeningLineIdentity({ fileId: 'a', pathId: 'alpha' });
  const beta = buildOpeningLineIdentity({ fileId: 'b', pathId: 'beta' });
  const proof = { credit: 'full' as const, expectedPlies: 4, observedPlies: 4, contentRevision: alpha.contentRevision };

  await appendScoreEvent({
    episodeId: 'ea', attemptId: 'aa', sequence: 0, rulesVersion: 1, at: 1000, mode: 'play',
    line: alpha, kind: 'knowledge', knowledge: 'learning', srsDue: true,
  }, owner);
  await appendScoreEvent({
    episodeId: 'ea', attemptId: 'aa', sequence: 1, rulesVersion: 1, at: 1001, mode: 'play',
    line: alpha, kind: 'complete', completion: proof,
  }, owner);
  await appendScoreEvent({
    episodeId: 'eb', attemptId: 'ab', sequence: 0, rulesVersion: 1, at: 2000, mode: 'recite',
    line: beta, kind: 'knowledge', knowledge: 'learning', srsDue: true,
  }, owner);
  await appendScoreEvent({
    episodeId: 'eb', attemptId: 'ab', sequence: 1, rulesVersion: 1, at: 2001, mode: 'recite',
    line: beta, kind: 'complete', completion: proof,
  }, owner);

  const before = await loadScore(undefined, owner);
  assert.equal(before.results.length, 2);
  const betaBefore = before.results.find(r => r.line.pathId === 'beta');
  assert.equal(betaBefore?.bonus, 10);

  const alphaRowCount = () => sqlite.prepare(
    `SELECT COUNT(*) AS n FROM score_results WHERE path_id = 'alpha'`,
  ).get() as { n: number };
  const betaPayload = () => String(sqlite.prepare(
    `SELECT payload FROM score_results WHERE path_id = 'beta'`,
  ).get()?.payload);

  const stableBeta = betaPayload();
  interruptProjection = true;
  await assert.rejects(appendScoreEvent({
    episodeId: 'ea2', attemptId: 'aa2', sequence: 0, rulesVersion: 1, at: 3000, mode: 'play',
    line: alpha, kind: 'wrong',
  }, owner), /projection_interrupted/);
  assert.equal(betaPayload(), stableBeta);
  assert.equal(alphaRowCount().n, 1);

  interruptProjection = false;
  await appendScoreEvent({
    episodeId: 'ea2', attemptId: 'aa2', sequence: 0, rulesVersion: 1, at: 3000, mode: 'play',
    line: alpha, kind: 'wrong',
  }, owner);
  const after = await loadScore(undefined, owner);
  assert.equal(after.results.find(r => r.line.pathId === 'beta')?.delta, betaBefore?.delta);
  const alphaWrong = after.results
    .filter(r => r.line.pathId === 'alpha')
    .reduce((sum, r) => sum + r.wrong, 0);
  assert.equal(alphaWrong, 1);
  assert.equal(betaPayload(), stableBeta);
});

test('a complete read failure is thrown instead of a fake zero score', async t => {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  const adapter = {
    ...mockAdapter(sqlite),
    async getAll() { throw new Error('read_failed'); },
    async getFirst() { throw new Error('read_failed'); },
  };
  t.mock.method(ExpoOpeningsSqlDatabase, 'open', async () => adapter as unknown as ExpoOpeningsSqlDatabase);
  await assert.rejects(loadScore(undefined, `read-fail-${Date.now()}`), /read_failed/);
});
