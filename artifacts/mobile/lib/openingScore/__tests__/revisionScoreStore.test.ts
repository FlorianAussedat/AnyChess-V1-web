import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { buildOpeningLineIdentity } from '../../openingStats/identity.ts';
import { ExpoOpeningsSqlDatabase } from '../../openingsSqlite/ExpoOpeningsSqlDatabase.ts';
import type { SqlValue } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { defaultKeyValueStorage } from '../../storage/AsyncKeyValueStorage.ts';
import { appendScoreEvent, bindOpeningScoreSession, flushScore, loadScore, mergeScoreEvents, loadScoreCheckpoint, releaseOpeningScoreJournal } from '../store.ts';
import { publishOwnerSession, resetOwnerSessionForTests } from '../../sqlitePreview/ownerSessionContext.ts';
import type { ScoreEvent } from '../score.ts';
import { transferScoreJournal } from '../transport.ts';

function mockAdapter(sqlite: DatabaseSync, options?: { failWrites?: () => boolean; failAfterMeta?: () => boolean; failSql?: (sql: string) => boolean }) {
  let depth = 0;
  return {
    async exec(sql: string) { sqlite.exec(sql); },
    async run(sql: string, params: readonly SqlValue[] = []) {
      if (options?.failWrites?.() || options?.failSql?.(sql)) throw new Error('SQLITE_FULL');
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
  await assert.rejects(transferScoreJournal(input), { message: 'local_quota', stage: 'score.persist_download' });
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

test('CloudSyncEngine syncs documents but reports score failure, then resumes the score', async t => {
  const { CloudSyncEngine } = await import('../../cloud/CloudSyncEngine.ts');
  const { MemoryCloudAuth, MemoryCloudRemote } = await import('../../cloud/MemoryCloud.ts');
  const { MemoryKeyValueStorage } = await import('../../storage/KeyValueStorage.ts');
  const { setCloudTransferReadersForTests } = await import('../../cloud/syncTransport.ts');
  const { __resetCloudOperationCoordinatorForTests } = await import('../../cloud/operationCoordinator.ts');
  const { StorageKeys } = await import('../../storage/StorageKeys.ts');
  const db = new DatabaseSync(':memory:');
  t.mock.method(ExpoOpeningsSqlDatabase, 'open', async () =>
    mockAdapter(db) as unknown as ExpoOpeningsSqlDatabase);
  const storage = new MemoryKeyValueStorage();
  __resetCloudOperationCoordinatorForTests(storage);
  let connection: 'wifi' | 'cellular' = 'wifi';
  setCloudTransferReadersForTests({ transport: async () => connection, wifiOnly: async () => true });
  const auth = new MemoryCloudAuth();
  const remote = new MemoryCloudRemote();
  const engine = new CloudSyncEngine(storage, auth, remote);
  t.after(() => {
    engine.dispose();
    setCloudTransferReadersForTests({ transport: null, wifiOnly: null });
    __resetCloudOperationCoordinatorForTests(new MemoryKeyValueStorage());
    db.close();
  });
  const signed = await engine.signUp('score-passe2@example.test', 'secret1');
  assert.equal(signed.ok, true);
  if (!signed.ok) throw new Error('fixture authentication failed');
  const owner = signed.user.id;
  await storage.setItem(StorageKeys.repertoires.key, JSON.stringify({ folders: [], files: [], version: 2 }));
  await appendScoreEvent({
    attemptId: 'offline', episodeId: 'offline', sequence: 0, rulesVersion: 1,
    at: 1000, line: buildOpeningLineIdentity({ fileId: 'p', pathId: 'l' }), mode: 'play', kind: 'wrong',
  }, owner);
  let fail = true;
  let pushes = 0;
  Object.assign(remote, {
    openingScoreRemote: () => ({
      async push() { pushes++; if (fail) throw new Error('network_interrupted'); },
      async pull(_: number, cursor: string) { return { cursor, events: [], more: false }; },
    }),
  });
  connection = 'cellular';
  assert.equal((await engine.sync()).status, 'waiting_wifi');
  assert.equal(pushes, 0);
  connection = 'wifi';
  assert.notEqual((await engine.sync()).status, 'synced');
  assert.equal((await remote.listDocuments(owner)).some(d => d.docKey === StorageKeys.repertoires.key), true);
  assert.equal((await loadScoreCheckpoint(owner, 0)).uploadedRowid, 0);
  fail = false;
  assert.equal((await engine.sync()).status, 'synced');
  assert.equal((await loadScoreCheckpoint(owner, 0)).uploadedRowid, 1);
  engine.beginPersonalBackupHold();
  assert.notEqual((await engine.sync()).status, 'synced');
  assert.equal(pushes, 2);
  engine.releasePersonalBackupHold();

  const { CLOUD_ACTIVE_USER_KEY } = await import('../../cloud/syncableKeys.ts');
  const response = Promise.withResolvers<void>();
  const receiveStarted = Promise.withResolvers<void>();
  Object.assign(remote, {
    openingScoreRemote: () => ({
      async push() { throw new Error('unexpected-reupload'); },
      async pull() {
        receiveStarted.resolve();
        await response.promise;
        const line = buildOpeningLineIdentity({ fileId: 'p', pathId: 'l' });
        const event: ScoreEvent = { attemptId: 'remote', episodeId: 'remote', sequence: 0, rulesVersion: 1,
          at: 1001, line, mode: 'play', kind: 'hint' };
        return { cursor: '1', events: [event], more: false };
      },
    }),
  });
  const syncing = engine.sync();
  await receiveStarted.promise;
  await storage.setItem(CLOUD_ACTIVE_USER_KEY, 'different-device-owner');
  response.resolve();
  assert.notEqual((await syncing).status, 'synced');
  assert.equal((await loadScoreCheckpoint(owner, 0)).receivedCursor, '0');
  assert.equal(db.prepare("SELECT count(*) AS n FROM score_events WHERE attempt_id = 'remote'").get()?.n, 0);
});

test('personal backup entry points export v2, preserve score on v1 and replace it on repeat v2', async t => {
  const { createPersonalBackup } = await import('../../personalBackup/createBackup.ts');
  const { restorePersonalBackup } = await import('../../personalBackup/restoreBackup.ts');
  const { MemoryKeyValueStorage } = await import('../../storage/KeyValueStorage.ts');
  const { StorageKeys } = await import('../../storage/StorageKeys.ts');
  const { CLOUD_ACTIVE_USER_KEY } = await import('../../cloud/syncableKeys.ts');
  const { __resetCloudOperationCoordinatorForTests } = await import('../../cloud/operationCoordinator.ts');
  const { resumeInterruptedPersonalRestore, hasUnresolvedPersonalBackupRecovery } =
    await import('../../personalBackup/restoreJournal.ts');
  const db = new DatabaseSync(':memory:');
  let interrupt = false;
  t.mock.method(ExpoOpeningsSqlDatabase, 'open', async () =>
    mockAdapter(db, { failSql: sql => interrupt && sql === 'DELETE FROM score_events' }) as unknown as ExpoOpeningsSqlDatabase);
  const storage = new MemoryKeyValueStorage();
  __resetCloudOperationCoordinatorForTests(storage);
  t.after(() => {
    __resetCloudOperationCoordinatorForTests(new MemoryKeyValueStorage());
    db.close();
  });
  const owner = 'score-backup-entry';
  const line = buildOpeningLineIdentity({ fileId: 'p', pathId: 'l' });
  await storage.setItem(CLOUD_ACTIVE_USER_KEY, owner);
  await storage.setItem(StorageKeys.repertoires.key, JSON.stringify({ folders: [], files: [], version: 2 }));
  const v1 = await createPersonalBackup({ storage });
  const emptyV2 = await createPersonalBackup({ storage, includeScore: true });
  assert.equal(emptyV2.envelope.inventory.scoreEventCount, 0);
  const event: ScoreEvent = { attemptId: 'one', episodeId: 'one', sequence: 0, rulesVersion: 1,
    at: 1000, line, mode: 'play', kind: 'wrong' };
  await appendScoreEvent(event, owner);
  const v2 = await createPersonalBackup({ storage, includeScore: true });
  assert.equal(v2.envelope.formatVersion, 2);
  assert.equal(v2.envelope.inventory.scoreEventCount, 1);
  await appendScoreEvent({ ...event, attemptId: 'two', at: 2000 }, owner);
  const restore = (raw: string) => restorePersonalBackup({
    raw, storage, expectedOwnerId: owner,
    syncControl: { beginHold() {}, releaseHold() {}, async currentOwnerId() { return owner; } },
  });
  assert.equal((await restore(v1.fileText)).ok, true);
  assert.equal((await loadScore(line, owner)).results[0]?.delta, -6);
  interrupt = true;
  assert.equal((await restore(v2.fileText)).ok, false);
  assert.equal(await hasUnresolvedPersonalBackupRecovery(storage), true);
  assert.equal((await loadScore(line, owner)).results[0]?.delta, -6);
  interrupt = false;
  assert.equal((await resumeInterruptedPersonalRestore(storage)).action, 'cleared-completed');
  assert.equal(await hasUnresolvedPersonalBackupRecovery(storage), false);
  assert.equal((await loadScore(line, owner)).results[0]?.delta, -3);
  for (let i = 0; i < 2; i++) {
    assert.equal((await restore(v2.fileText)).ok, true);
    assert.equal((await loadScore(line, owner)).results[0]?.delta, -3);
  }
  assert.equal((await restore(emptyV2.fileText)).ok, true);
  assert.deepEqual((await loadScore(line, owner)).results, []);
  const other = 'other-backup-owner';
  const otherStorage = new MemoryKeyValueStorage();
  await otherStorage.setItem(CLOUD_ACTIVE_USER_KEY, other);
  __resetCloudOperationCoordinatorForTests(otherStorage);
  const rejected = await restorePersonalBackup({
    raw: v2.fileText, storage: otherStorage, expectedOwnerId: other, acceptAccountMismatch: true,
  });
  assert.ok(!rejected.ok && rejected.reason === 'account-mismatch');
});

test('v2 restore resume finishes forward from reloading with a staged score', async t => {
  const { createPersonalBackup } = await import('../../personalBackup/createBackup.ts');
  const { MemoryKeyValueStorage } = await import('../../storage/KeyValueStorage.ts');
  const { StorageKeys } = await import('../../storage/StorageKeys.ts');
  const { CLOUD_ACTIVE_USER_KEY } = await import('../../cloud/syncableKeys.ts');
  const { __resetCloudOperationCoordinatorForTests } = await import('../../cloud/operationCoordinator.ts');
  const {
    resumeInterruptedPersonalRestore, writeRestoreJournal, hasUnresolvedPersonalBackupRecovery,
  } = await import('../../personalBackup/restoreJournal.ts');
  const { docsIntegrityDigest } = await import('../../personalBackup/integrity.ts');
  const { readSyncableDocs } = await import('../../cloud/accountSpace.ts');
  const { stageScoreRestore } = await import('../store.ts');
  const db = new DatabaseSync(':memory:');
  t.mock.method(ExpoOpeningsSqlDatabase, 'open', async () =>
    mockAdapter(db) as unknown as ExpoOpeningsSqlDatabase);
  const storage = new MemoryKeyValueStorage();
  __resetCloudOperationCoordinatorForTests(storage);
  t.after(() => {
    __resetCloudOperationCoordinatorForTests(new MemoryKeyValueStorage());
    db.close();
  });
  const owner = 'reload-score-resume';
  const line = buildOpeningLineIdentity({ fileId: 'p', pathId: 'l' });
  await storage.setItem(CLOUD_ACTIVE_USER_KEY, owner);
  await storage.setItem(StorageKeys.repertoires.key, JSON.stringify({ folders: [], files: [], version: 2 }));
  await appendScoreEvent({
    attemptId: 'live', episodeId: 'live', sequence: 0, rulesVersion: 1,
    at: 1000, line, mode: 'play', kind: 'hint',
  }, owner);
  const backup = await createPersonalBackup({ storage, includeScore: true });
  await appendScoreEvent({
    attemptId: 'later', episodeId: 'later', sequence: 0, rulesVersion: 1,
    at: 2000, line, mode: 'play', kind: 'wrong',
  }, owner);
  assert.equal((await loadScore(line, owner)).results.reduce((s, r) => s + r.delta, 0), -5);
  const docs = await readSyncableDocs(storage);
  const digest = await docsIntegrityDigest(docs);
  const restoreId = `${backup.envelope.backupId}:reload`;
  await stageScoreRestore(owner, restoreId, backup.envelope.scoreJournal!.events);
  await writeRestoreJournal(storage, {
    version: 1,
    phase: 'reloading',
    ownerId: owner,
    backupId: backup.envelope.backupId,
    safetyBackupKey: null,
    previousDocsDigest: digest,
    targetDocsDigest: digest,
    scoreRestoreId: restoreId,
    startedAtIso: new Date().toISOString(),
    holdPersisted: true,
  });
  assert.equal(await hasUnresolvedPersonalBackupRecovery(storage), true);
  const resumed = await resumeInterruptedPersonalRestore(storage);
  assert.equal(resumed.action, 'finished-reload');
  assert.equal(await hasUnresolvedPersonalBackupRecovery(storage), false);
  assert.equal((await loadScore(line, owner)).results[0]?.delta, -2);
});

test('private cloud v2 verifies its digest and restores a negative journal', async t => {
  const { createPrivateCloudBackup, restorePrivateCloudBackup } = await import('../../cloud/privateCloudBackups.ts');
  const { MemoryCloudRemote } = await import('../../cloud/MemoryCloud.ts');
  const { MemoryKeyValueStorage } = await import('../../storage/KeyValueStorage.ts');
  const { CLOUD_ACTIVE_USER_KEY } = await import('../../cloud/syncableKeys.ts');
  const { __resetCloudOperationCoordinatorForTests } = await import('../../cloud/operationCoordinator.ts');
  const { setCloudTransferReadersForTests } = await import('../../cloud/syncTransport.ts');
  const db = new DatabaseSync(':memory:');
  t.mock.method(ExpoOpeningsSqlDatabase, 'open', async () =>
    mockAdapter(db) as unknown as ExpoOpeningsSqlDatabase);
  const storage = new MemoryKeyValueStorage();
  __resetCloudOperationCoordinatorForTests(storage);
  setCloudTransferReadersForTests({ transport: async () => 'wifi' });
  t.after(() => {
    setCloudTransferReadersForTests({ transport: null });
    __resetCloudOperationCoordinatorForTests(new MemoryKeyValueStorage());
    db.close();
  });
  const owner = 'private-v2-entry';
  const line = buildOpeningLineIdentity({ fileId: 'p', pathId: 'l' });
  await storage.setItem(CLOUD_ACTIVE_USER_KEY, owner);
  const remote = Object.assign(new MemoryCloudRemote(), { openingScoreRemote() { throw new Error('unexpected-sync'); } });
  const event: ScoreEvent = { attemptId: 'original', episodeId: 'exercise', sequence: 0, rulesVersion: 1,
    at: 1000, line, mode: 'play', kind: 'wrong' };
  await appendScoreEvent(event, owner);
  const created = await createPrivateCloudBackup({ storage, remote, userId: owner });
  if (!created.ok) throw new Error(created.reason);
  assert.equal(created.meta.inventory.scoreEventCount, 1);
  const repeated = await createPrivateCloudBackup({ storage, remote, userId: owner });
  assert.ok(repeated.ok && repeated.deduped);
  await appendScoreEvent({ ...event, attemptId: 'later' }, owner);
  const { CloudOperationError } = await import('../../cloud/diagnostics.ts');
  const limited = t.mock.method(remote, 'putPrivateBackup', async () => {
    throw new CloudOperationError('local_quota', 'test.backup', 'remote', 413);
  });
  const oversized = await createPrivateCloudBackup({ storage, remote, userId: owner });
  assert.ok(!oversized.ok && oversized.reason === 'too-large');
  assert.equal((await remote.listPrivateBackups(owner)).length, 1);
  limited.mock.restore();

  const restore = () => restorePrivateCloudBackup({ storage, remote, userId: owner, backupId: created.meta.id });
  const getPrivateBackup = remote.getPrivateBackup.bind(remote);
  const tampered = t.mock.method(remote, 'getPrivateBackup', async (userId: string, id: string) => {
    const record = await getPrivateBackup(userId, id);
    return record && { ...record, contentSha256: 'invalid' };
  });
  const failed = await restore();
  assert.ok(!failed.ok && failed.reason === 'corrupt');
  assert.equal((await loadScore(line, owner)).results[0]?.delta, -6);
  tampered.mock.restore();
  assert.equal((await restore()).ok, true);
  assert.equal((await loadScore(line, owner)).results[0]?.delta, -3);
});

test('keep-local reconciles a lost HTTP response without a second destructive replace', async t => {
  const { CloudSyncEngine } = await import('../../cloud/CloudSyncEngine.ts');
  const { MemoryCloudAuth, MemoryCloudRemote } = await import('../../cloud/MemoryCloud.ts');
  const { setCloudEngineForTests } = await import('../../cloud/cloudStore.ts');
  const { resolvePostRestoreDecision } = await import('../../cloud/postRestoreResume.ts');
  const {
    readPersistedCloudHold, writePersistedCloudHold, readKeepLocalReplaceIntent,
  } = await import('../../personalBackup/restoreJournal.ts');
  const { MemoryKeyValueStorage } = await import('../../storage/KeyValueStorage.ts');
  const { __resetCloudOperationCoordinatorForTests } = await import('../../cloud/operationCoordinator.ts');
  const { WORKSPACE_GENERATION_DOC_KEY } = await import('../../cloud/workspaceGeneration.ts');
  const db = new DatabaseSync(':memory:');
  t.mock.method(ExpoOpeningsSqlDatabase, 'open', async () =>
    mockAdapter(db) as unknown as ExpoOpeningsSqlDatabase);
  const storage = new MemoryKeyValueStorage();
  __resetCloudOperationCoordinatorForTests(storage);
  const auth = new MemoryCloudAuth();
  const remote = new MemoryCloudRemote();
  const engine = new CloudSyncEngine(storage, auth, remote);
  setCloudEngineForTests(engine);
  t.after(() => {
    engine.dispose();
    setCloudEngineForTests(null);
    __resetCloudOperationCoordinatorForTests(new MemoryKeyValueStorage());
    db.close();
  });
  auth.seed('lost-http@example.test', 'secret1', 'lost-http-owner');
  const signed = await engine.signIn('lost-http@example.test', 'secret1');
  assert.ok(signed.ok);
  const owner = signed.user.id;
  const line = buildOpeningLineIdentity({ fileId: 'p', pathId: 'l' });
  await appendScoreEvent({
    attemptId: 'local', episodeId: 'local', sequence: 0, rulesVersion: 1,
    at: 1000, line, mode: 'play', kind: 'wrong',
  }, owner);
  Object.assign(remote, {
    openingScoreRemote: () => ({
      async push() {},
      async pull(_generation: number, cursor: string) {
        return { cursor, events: [], more: false };
      },
    }),
  });
  let replaceCount = 0;
  let blockReconcileList = false;
  const replace = remote.replaceWorkspaceAtomic.bind(remote);
  const listDocuments = remote.listDocuments.bind(remote);
  t.mock.method(remote, 'replaceWorkspaceAtomic', async (userId: string, input: Parameters<typeof replace>[1]) => {
    replaceCount += 1;
    const result = await replace(userId, input);
    // Server committed; HTTP body never reaches the client, then the process dies
    // before catch-path reconciliation can list documents.
    blockReconcileList = true;
    throw new Error('http_response_lost');
  });
  t.mock.method(remote, 'listDocuments', async (userId: string) => {
    if (blockReconcileList) throw new Error('process_died_before_reconcile');
    return listDocuments(userId);
  });
  await writePersistedCloudHold(storage, {
    version: 1, ownerId: owner, reason: 'restore', sinceIso: new Date().toISOString(),
  });
  engine.beginPersonalBackupHold();

  const first = await resolvePostRestoreDecision({
    storage, remote, userId: owner, decision: 'keep-local',
  });
  assert.equal(first.ok, false);
  assert.ok(await readPersistedCloudHold(storage), 'hold stays when the outcome is still ambiguous');
  const intent = await readKeepLocalReplaceIntent(storage);
  assert.ok(intent);
  assert.equal(intent?.newGeneration, 1);
  blockReconcileList = false;
  const remoteGen = JSON.parse(
    String((await remote.listDocuments(owner))
      .find(d => d.docKey === WORKSPACE_GENERATION_DOC_KEY && !d.deletedAt)?.payload),
  ) as { generation: number };
  assert.equal(remoteGen.generation, 1, 'server already committed the first replace');
  assert.equal(replaceCount, 1);

  // Simulate app restart: same durable storage, new decision attempt.
  const second = await resolvePostRestoreDecision({
    storage, remote, userId: owner, decision: 'keep-local',
  });
  if (!second.ok) throw new Error(JSON.stringify(second));
  assert.equal(second.workspaceGeneration, 1);
  assert.equal(replaceCount, 1, 'must not issue a second destructive replace');
  assert.equal(await readPersistedCloudHold(storage), null);
  assert.equal(await readKeepLocalReplaceIntent(storage), null);
  assert.equal((await loadScore(line, owner)).results[0]?.delta, -3);
});

test('take-remote clears a leftover keep-local replace intent', async t => {
  const { CloudSyncEngine } = await import('../../cloud/CloudSyncEngine.ts');
  const { MemoryCloudAuth, MemoryCloudRemote } = await import('../../cloud/MemoryCloud.ts');
  const { setCloudEngineForTests } = await import('../../cloud/cloudStore.ts');
  const { resolvePostRestoreDecision } = await import('../../cloud/postRestoreResume.ts');
  const {
    readPersistedCloudHold, writePersistedCloudHold, writeKeepLocalReplaceIntent, readKeepLocalReplaceIntent,
  } = await import('../../personalBackup/restoreJournal.ts');
  const { MemoryKeyValueStorage } = await import('../../storage/KeyValueStorage.ts');
  const { __resetCloudOperationCoordinatorForTests } = await import('../../cloud/operationCoordinator.ts');
  const { WORKSPACE_GENERATION_DOC_KEY } = await import('../../cloud/workspaceGeneration.ts');
  const db = new DatabaseSync(':memory:');
  t.mock.method(ExpoOpeningsSqlDatabase, 'open', async () =>
    mockAdapter(db) as unknown as ExpoOpeningsSqlDatabase);
  const storage = new MemoryKeyValueStorage();
  __resetCloudOperationCoordinatorForTests(storage);
  const auth = new MemoryCloudAuth();
  const remote = new MemoryCloudRemote();
  const engine = new CloudSyncEngine(storage, auth, remote);
  setCloudEngineForTests(engine);
  t.after(() => {
    engine.dispose();
    setCloudEngineForTests(null);
    __resetCloudOperationCoordinatorForTests(new MemoryKeyValueStorage());
    db.close();
  });
  auth.seed('clear-intent@example.test', 'secret1', 'clear-intent-owner');
  const signed = await engine.signIn('clear-intent@example.test', 'secret1');
  assert.ok(signed.ok);
  const owner = signed.user.id;
  Object.assign(remote, {
    openingScoreRemote: () => ({
      async push() {},
      async pull(_generation: number, cursor: string) {
        return { cursor, events: [], more: false };
      },
    }),
  });
  await remote.replaceWorkspaceAtomic(owner, {
    documents: [],
    generationDocKey: WORKSPACE_GENERATION_DOC_KEY,
    generationPayload: JSON.stringify({
      version: 1, generation: 2, updatedAtIso: new Date().toISOString(), ownerId: owner,
    }),
    newGeneration: 2,
  });
  await writeKeepLocalReplaceIntent(storage, {
    version: 1,
    ownerId: owner,
    expectedGeneration: 0,
    newGeneration: 1,
    token: 'stale-token',
    scoreDigest: null,
    generationPayload: JSON.stringify({
      version: 1, generation: 1, updatedAtIso: new Date().toISOString(), ownerId: owner,
    }),
    docsDigest: 'deadbeef'.repeat(8),
    createdAtIso: new Date().toISOString(),
  });
  await writePersistedCloudHold(storage, {
    version: 1, ownerId: owner, reason: 'restore', sinceIso: new Date().toISOString(),
  });
  engine.beginPersonalBackupHold();
  const restored = await resolvePostRestoreDecision({
    storage, remote, userId: owner, decision: 'take-remote',
  });
  if (!restored.ok) throw new Error(JSON.stringify(restored));
  assert.equal(await readKeepLocalReplaceIntent(storage), null);
  assert.equal(await readPersistedCloudHold(storage), null);
});

test('workspace decisions keep, defer and restore the score generation under the real coordinator', async t => {
  const { CloudSyncEngine } = await import('../../cloud/CloudSyncEngine.ts');
  const { MemoryCloudAuth, MemoryCloudRemote } = await import('../../cloud/MemoryCloud.ts');
  const { setCloudEngineForTests } = await import('../../cloud/cloudStore.ts');
  const { resolvePostRestoreDecision } = await import('../../cloud/postRestoreResume.ts');
  const { readPersistedCloudHold, writePersistedCloudHold } = await import('../../personalBackup/restoreJournal.ts');
  const { MemoryKeyValueStorage } = await import('../../storage/KeyValueStorage.ts');
  const { __resetCloudOperationCoordinatorForTests } = await import('../../cloud/operationCoordinator.ts');
  const db = new DatabaseSync(':memory:');
  t.mock.method(ExpoOpeningsSqlDatabase, 'open', async () =>
    mockAdapter(db) as unknown as ExpoOpeningsSqlDatabase);
  const storage = new MemoryKeyValueStorage();
  __resetCloudOperationCoordinatorForTests(storage);
  const auth = new MemoryCloudAuth();
  const remote = new MemoryCloudRemote();
  const engine = new CloudSyncEngine(storage, auth, remote);
  setCloudEngineForTests(engine);
  t.after(() => {
    engine.dispose();
    setCloudEngineForTests(null);
    __resetCloudOperationCoordinatorForTests(new MemoryKeyValueStorage());
    db.close();
  });
  auth.seed('score-generation@example.test', 'secret1', 'score-generation-owner');
  const signed = await engine.signIn('score-generation@example.test', 'secret1');
  assert.ok(signed.ok);
  const owner = signed.user.id;
  const line = buildOpeningLineIdentity({ fileId: 'p', pathId: 'l' });
  const local: ScoreEvent = { attemptId: 'local', episodeId: 'local', sequence: 0, rulesVersion: 1,
    at: 1000, line, mode: 'play', kind: 'wrong' };
  const server: ScoreEvent = { ...local, attemptId: 'other-device', episodeId: 'other-device', kind: 'hint' };
  await appendScoreEvent(local, owner);
  let generation = 0;
  let published: readonly ScoreEvent[] = [];
  let interruptedToken: string | undefined;
  const replace = remote.replaceWorkspaceAtomic.bind(remote);
  t.mock.method(remote, 'replaceWorkspaceAtomic', async (userId: string, input: Parameters<typeof replace>[1]) => {
    const score = (input as { score?: { expectedGeneration: number; token: string; events: readonly ScoreEvent[] } }).score;
    assert.equal(score?.expectedGeneration, generation);
    assert.ok(score);
    if (interruptedToken === undefined) {
      interruptedToken = score.token;
      throw new Error('interrupted-during-staging');
    }
    assert.equal(score.token, interruptedToken);
    const result = await replace(userId, input);
    generation = input.newGeneration;
    published = score.events;
    return result;
  });
  Object.assign(remote, {
    openingScoreRemote: () => ({
      async push() { throw new Error('unexpected-score-upload'); },
      async pull(requestGeneration: number, cursor: string) {
        assert.equal(requestGeneration, generation);
        return cursor === '0' ? { cursor: '1', events: [server], more: false }
          : { cursor, events: [], more: false };
      },
    }),
  });
  const hold = async () => {
    await writePersistedCloudHold(storage, { version: 1, ownerId: owner, reason: 'restore', sinceIso: new Date().toISOString() });
    engine.beginPersonalBackupHold();
  };
  const decision = (action: 'defer' | 'keep-local' | 'take-remote') =>
    resolvePostRestoreDecision({ storage, remote, userId: owner, decision: action });
  await hold();
  assert.deepEqual(await decision('defer'), { ok: true, decision: 'defer', syncReleased: false });
  assert.ok(await readPersistedCloudHold(storage));
  assert.equal(generation, 0);
  assert.equal((await decision('keep-local')).ok, false);
  assert.ok(await readPersistedCloudHold(storage));
  assert.equal(generation, 0);
  const kept = await decision('keep-local');
  if (!kept.ok) throw new Error(JSON.stringify(kept));
  assert.equal(generation, 1);
  assert.equal(published[0]?.attemptId, local.attemptId);
  assert.equal(await readPersistedCloudHold(storage), null);
  await hold();
  const restored = await decision('take-remote');
  if (!restored.ok) throw new Error(JSON.stringify(restored));
  assert.equal(await readPersistedCloudHold(storage), null);
  assert.equal((await loadScore(line, owner)).results[0]?.delta, -2);
});

test('refuses a score read that finishes after the owner session changed', async t => {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => {
    sqlite.close();
    bindOpeningScoreSession(null);
    releaseOpeningScoreJournal('guest');
    releaseOpeningScoreJournal('acct-aaaaaaaaaaaa');
    resetOwnerSessionForTests();
  });
  let releaseRead!: () => void;
  const readGate = new Promise<void>((resolve) => {
    releaseRead = resolve;
  });
  let enteredRead!: () => void;
  const readStarted = new Promise<void>((resolve) => {
    enteredRead = resolve;
  });
  const adapter = mockAdapter(sqlite);
  const originalGetAll = adapter.getAll.bind(adapter);
  const originalGetFirst = adapter.getFirst.bind(adapter);
  adapter.getFirst = async (sql: string, params: readonly SqlValue[] = []) => {
    if (/score_meta/.test(sql)) {
      enteredRead();
      await readGate;
    }
    return originalGetFirst(sql, params);
  };
  adapter.getAll = async (sql: string, params: readonly SqlValue[] = []) => originalGetAll(sql, params);
  t.mock.method(ExpoOpeningsSqlDatabase, 'open', async () => adapter as unknown as ExpoOpeningsSqlDatabase);
  publishOwnerSession({
    owner: 'guest',
    spaceId: 'guest-space',
    generation: '1',
    epoch: 1,
  });
  bindOpeningScoreSession('guest');
  const pending = loadScore(undefined, 'guest');
  await readStarted;
  publishOwnerSession({
    owner: 'acct-aaaaaaaaaaaa',
    spaceId: 'account-space',
    generation: '1',
    epoch: 2,
  });
  bindOpeningScoreSession('acct-aaaaaaaaaaaa');
  releaseRead();
  await assert.rejects(pending, /sqlitepreview_stale_session/);
});
