import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { buildOpeningLineIdentity } from '../../openingStats/identity.ts';
import { ExpoOpeningsSqlDatabase } from '../../openingsSqlite/ExpoOpeningsSqlDatabase.ts';
import type { SqlValue } from '../../openingsSqlite/OpeningsSqlDatabase.ts';
import { defaultKeyValueStorage } from '../../storage/AsyncKeyValueStorage.ts';
import { appendScoreEvent, flushScore, loadScore } from '../store.ts';
import type { ScoreEvent } from '../score.ts';

test('the journal survives a failed SQLite write while shared AsyncStorage refuses writes', async t => {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  const rejectAsyncStorage = t.mock.method(defaultKeyValueStorage, 'setItem', async () => {
    throw new Error('local_quota');
  });
  let fail = true;
  const adapter = {
    async exec(sql: string) { sqlite.exec(sql); },
    async run(sql: string, params: readonly SqlValue[] = []) {
      if (fail) throw new Error('SQLITE_FULL');
      sqlite.prepare(sql).run(...params);
    },
    async getAll(sql: string, params: readonly SqlValue[] = []) {
      return sqlite.prepare(sql).all(...params);
    },
    async getFirst(sql: string, params: readonly SqlValue[] = []) {
      return sqlite.prepare(sql).get(...params) ?? null;
    },
  };
  t.mock.method(ExpoOpeningsSqlDatabase, 'open', async () => adapter as unknown as ExpoOpeningsSqlDatabase);
  const owner = 'quota-test';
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
