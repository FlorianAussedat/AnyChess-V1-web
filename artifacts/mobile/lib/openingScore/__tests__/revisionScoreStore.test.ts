import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { buildOpeningLineIdentity } from '../../openingStats/identity.ts';
import { ExpoOpeningsSqlDatabase } from '../../openingsSqlite/ExpoOpeningsSqlDatabase.ts';
import type { SqlValue } from '../../openingsSqlite/OpeningsSqlDatabase.ts';
import { defaultKeyValueStorage } from '../../storage/AsyncKeyValueStorage.ts';
import { appendScoreEvent, flushScore, loadScore, mergeScoreEvents, loadScoreCheckpoint } from '../store.ts';
import type { ScoreEvent } from '../score.ts';
import { transferScoreJournal } from '../transport.ts';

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

test('a later successful line flush must not mask an earlier failed projection via meta', async t => {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  let interruptProjection = false;
  const adapter = mockAdapter(sqlite, { failAfterMeta: () => interruptProjection });
  t.mock.method(ExpoOpeningsSqlDatabase, 'open', async () => adapter as unknown as ExpoOpeningsSqlDatabase);
  const owner = `meta-gap-${Date.now()}`;
  const alpha = buildOpeningLineIdentity({ fileId: 'a', pathId: 'alpha' });
  const beta = buildOpeningLineIdentity({ fileId: 'b', pathId: 'beta' });
  const proof = {
    credit: 'full' as const,
    expectedPlies: 4,
    observedPlies: 4,
    contentRevision: alpha.contentRevision,
  };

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

  const metaCount = () => Number(
    (sqlite.prepare('SELECT event_count AS n FROM score_projection_meta WHERE id = 1').get() as { n?: number } | undefined)?.n ?? -1,
  );
  const eventCount = () => Number(
    (sqlite.prepare('SELECT COUNT(*) AS n FROM score_events').get() as { n: number }).n,
  );
  const alphaWrongInResults = () => {
    const rows = sqlite.prepare(
      `SELECT payload FROM score_results WHERE path_id = 'alpha'`,
    ).all() as { payload: string }[];
    return rows.reduce((sum, row) => sum + (JSON.parse(row.payload).wrong ?? 0), 0);
  };

  interruptProjection = true;
  await assert.rejects(appendScoreEvent({
    episodeId: 'ea2', attemptId: 'aa2', sequence: 0, rulesVersion: 1, at: 3000, mode: 'play',
    line: alpha, kind: 'wrong',
  }, owner), /projection_interrupted/);
  assert.equal(alphaWrongInResults(), 0);
  assert.notEqual(metaCount(), eventCount(), 'A failure must leave projection meta behind the journal');

  interruptProjection = false;
  // No loadScore / ensureProjection between A failure and B success.
  await appendScoreEvent({
    episodeId: 'eb2', attemptId: 'ab2', sequence: 0, rulesVersion: 1, at: 4000, mode: 'recite',
    line: beta, kind: 'wrong',
  }, owner);

  assert.equal(metaCount(), eventCount(), 'meta may catch up only with a coherent projection');
  assert.equal(alphaWrongInResults(), 1, 'A must not stay stale once meta matches the journal');
  const betaWrong = (
    sqlite.prepare(`SELECT payload FROM score_results WHERE path_id = 'beta'`).all() as { payload: string }[]
  ).reduce((sum, row) => sum + (JSON.parse(row.payload).wrong ?? 0), 0);
  assert.equal(betaWrong, 1);
});

test('loadScore and flushScore do not interleave on the journal tail', async t => {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  const order: string[] = [];
  let releaseLoad: (() => void) | undefined;
  const loadGate = new Promise<void>(resolve => { releaseLoad = resolve; });
  let loadEntered = false;
  const base = mockAdapter(sqlite);
  const adapter = {
    ...base,
    async getAll(sql: string, params: readonly SqlValue[] = []) {
      if (/FROM score_results\b/i.test(sql) && !loadEntered) {
        loadEntered = true;
        order.push('load-begin');
        await loadGate;
        order.push('load-end');
      }
      return base.getAll(sql, params);
    },
    async run(sql: string, params: readonly SqlValue[] = []) {
      if (/INSERT OR IGNORE INTO score_events/i.test(sql) || /INSERT INTO score_events/i.test(sql)) {
        order.push('flush-insert');
      }
      return base.run(sql, params);
    },
  };
  t.mock.method(ExpoOpeningsSqlDatabase, 'open', async () => adapter as unknown as ExpoOpeningsSqlDatabase);
  const owner = `serialize-${Date.now()}`;
  const line = buildOpeningLineIdentity({ fileId: 's', pathId: 'line' });
  await appendScoreEvent({
    episodeId: 'e0', attemptId: 'a0', sequence: 0, rulesVersion: 1, at: 1, mode: 'play',
    line, kind: 'wrong',
  }, owner);
  order.length = 0;
  loadEntered = false;

  const loadPromise = loadScore(undefined, owner);
  for (let i = 0; i < 50 && !loadEntered; i += 1) await new Promise(r => setTimeout(r, 0));
  assert.equal(loadEntered, true);

  const flushPromise = appendScoreEvent({
    episodeId: 'e1', attemptId: 'a1', sequence: 0, rulesVersion: 1, at: 2, mode: 'play',
    line, kind: 'wrong',
  }, owner);
  await new Promise(r => setTimeout(r, 0));
  assert.equal(order.includes('flush-insert'), false, 'flush must wait until load releases the journal tail');

  releaseLoad?.();
  await Promise.all([loadPromise, flushPromise]);
  assert.deepEqual(
    order.filter(step => step === 'load-begin' || step === 'load-end' || step === 'flush-insert'),
    ['load-begin', 'load-end', 'flush-insert'],
  );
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

test('remote pages deduplicate and quarantine a collision in either arrival order', async t => {
  const dbs = new Map<string, DatabaseSync>();
  t.after(() => { for (const db of dbs.values()) db.close(); });
  t.mock.method(ExpoOpeningsSqlDatabase, 'open', async (name: string) => {
    const db = new DatabaseSync(':memory:');
    dbs.set(name, db);
    return mockAdapter(db) as unknown as ExpoOpeningsSqlDatabase;
  });
  const line = buildOpeningLineIdentity({ fileId: 'pgn', pathId: 'line' });
  const event: ScoreEvent = { line, kind: 'wrong', episodeId: 'episode', attemptId: 'attempt',
    sequence: 0, at: 1000, mode: 'play', rulesVersion: 1 };
  const other: ScoreEvent = { ...event, kind: 'hint' };
  for (const [owner, first, second] of [
    ['device-a', event, other], ['device-b', other, event],
  ] as const) {
    assert.deepEqual(await mergeScoreEvents(owner, [first, first]), { inserted: 1, collisions: 0 });
    assert.equal((await loadScore(undefined, owner)).results.length, 1);
    assert.deepEqual(await mergeScoreEvents(owner, [second]), { inserted: 0, collisions: 1 });
    assert.deepEqual((await loadScore(undefined, owner)).results, []);
  }
  for (const db of dbs.values()) {
    assert.equal(db.prepare('SELECT count(*) n FROM score_event_conflicts').get()?.n, 2);
  }
});

test('transfer only advances durable checkpoints and can retry an interrupted receive', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  let failReceive = false;
  t.mock.method(ExpoOpeningsSqlDatabase, 'open', async () =>
    mockAdapter(db, { failWrites: () => failReceive }) as unknown as ExpoOpeningsSqlDatabase);
  const owner = 'transport-device';
  const generation = 1;
  const line = buildOpeningLineIdentity({ fileId: 'file', pathId: 'path' });
  const local: ScoreEvent = { line, attemptId: 'a', episodeId: 'e',
    sequence: 0, rulesVersion: 1, at: 1, mode: 'play', kind: 'wrong' };
  const remoteEvent: ScoreEvent = { ...local, attemptId: 'b', sequence: 1, at: 2 };
  await appendScoreEvent(local, owner);
  let pushes = 0;
  let allowWrites = true;
  const remote = {
    async push() {
      pushes++;
      if (!allowWrites) throw new Error('network_interrupted');
    },
    async pull(_: number, after: string) {
      failReceive = pushes === 2;
      return after === '0'
        ? { cursor: '1', events: [remoteEvent], more: false }
        : { cursor: after, events: [], more: false };
    },
  };
  const input = { owner, generation, remote, assertCurrent() {} };
  allowWrites = false;
  await assert.rejects(transferScoreJournal(input), /network_interrupted/);
  assert.deepEqual(await loadScoreCheckpoint(owner, generation), { uploadedRowid: 0, receivedCursor: '0' });
  allowWrites = true;
  await assert.rejects(transferScoreJournal(input), /SQLITE_FULL/);
  assert.deepEqual(await loadScoreCheckpoint(owner, generation), { uploadedRowid: 1, receivedCursor: '0' });
  failReceive = false;
  pushes = 3;
  await transferScoreJournal(input);
  assert.deepEqual(await loadScoreCheckpoint(owner, generation), { uploadedRowid: 1, receivedCursor: '1' });
  assert.equal((await loadScore(line, owner)).results[0]?.delta, -6);
});

test('an older received presentation revises a later offline +10 on that line', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  t.mock.method(ExpoOpeningsSqlDatabase, 'open', async () =>
    mockAdapter(db) as unknown as ExpoOpeningsSqlDatabase);
  const owner = 'older-device-event';
  const line = buildOpeningLineIdentity({ fileId: 'file', pathId: 'path' });
  const presentation = (id: string, at: number): ScoreEvent => ({
    line, attemptId: id, episodeId: id, sequence: 0, rulesVersion: 1, at,
    mode: 'recite', kind: 'complete', knowledge: 'learning',
    completion: { credit: 'full', expectedPlies: 8, observedPlies: 8, contentRevision: 0 },
  });
  await appendScoreEvent(presentation('later', 2000), owner);
  assert.deepEqual((await loadScore(line, owner)).results.map(r => r.bonus), [10]);
  await mergeScoreEvents(owner, [presentation('earlier', 1000)]);
  assert.deepEqual((await loadScore(line, owner)).results.map(r => [r.episodeId, r.bonus]),
    [['earlier', 10], ['later', 0]]);
});
