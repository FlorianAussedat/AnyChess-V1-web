/**
 * PR09 — ledger soft-sharding volume, interrupt, merge, discovery.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MemoryKeyValueStorage } from '../../storage/KeyValueStorage.ts';
import {
  OpeningStatsStore,
  mergeOpeningStatsBatchPayload,
  mergeOpeningStatsMetaPayload,
  openingStatsBatchKey,
  listOpeningStatsBatchKeysFromStorage,
} from '../index.ts';
import {
  OPENING_STATS_SOFT_MAX_BYTES,
  OPENING_STATS_SOFT_MAX_EVENTS,
  openingStatsBatchPartKey,
  shouldShardOpeningStatsBatch,
} from '../softLimits.ts';
import type { OpeningMoveAttemptEvent, OpeningTrainingSession } from '../types.ts';

function makeEvent(
  i: number,
  monthDay = '2024-06-01',
  extra?: Partial<OpeningMoveAttemptEvent>,
): OpeningMoveAttemptEvent {
  const iso = `${monthDay}T10:00:00.000Z`;
  return {
    id: `e${i}`,
    sessionId: `s${Math.floor(i / 10)}`,
    line: {
      fileId: 'f',
      pathId: `p${i % 50}`,
      contentRevision: 0,
      chessFingerprint: null,
      side: 'white',
    },
    exerciseMode: 'recite-line',
    trainingSide: 'white',
    plyIndex: i % 20,
    fenBefore: null,
    expectedSan: 'e4',
    proposedSan: 'e4',
    attemptsOnPly: 1,
    wrongCountOnPly: 0,
    firstTrySuccess: true,
    autonomousSuccess: true,
    assisted: false,
    revealed: false,
    hintUsed: false,
    responseTimeMs: 300,
    outcome: 'correct-first-try',
    atMs: Date.parse(iso) + i,
    atIso: new Date(Date.parse(iso) + i).toISOString(),
    ...extra,
  };
}

function makeSession(id: string, eventIds: string[], day = '2024-06-01'): OpeningTrainingSession {
  return {
    id,
    exerciseMode: 'recite-line',
    trainingSide: 'white',
    status: 'completed',
    startedAtIso: `${day}T10:00:00.000Z`,
    endedAtIso: `${day}T10:05:00.000Z`,
    activeDurationMs: 60_000,
    expectedUserMoves: eventIds.length,
    presentedUserMoves: eventIds.length,
    resolvedUserMoves: eventIds.length,
    firstTryCorrect: eventIds.length,
    autonomousCorrect: eventIds.length,
    assistedCorrect: 0,
    wrongLegal: 0,
    technicalErrors: 0,
    hintsUsed: 0,
    revealedCount: 0,
    eventIds,
    lineIds: ['p0'],
    fileIds: ['f'],
  };
}

async function appendMany(
  store: OpeningStatsStore,
  count: number,
  opts?: { day?: string; pad?: string },
) {
  const day = opts?.day ?? '2024-06-01';
  const chunk = 500;
  for (let start = 0; start < count; start += chunk) {
    const n = Math.min(chunk, count - start);
    const events = Array.from({ length: n }, (_, j) => {
      const i = start + j;
      return makeEvent(i, day, opts?.pad ? { fenBefore: opts.pad } : undefined);
    });
    const sid = `s-batch-${start}`;
    await store.appendSession(
      makeSession(
        sid,
        events.map((e) => e.id),
        day,
      ),
      events,
    );
  }
}

describe('PR09 ledger soft-sharding', () => {
  it('keeps 1000 events in a single monthly document under soft max', async () => {
    const storage = new MemoryKeyValueStorage();
    const store = new OpeningStatsStore(storage);
    await appendMany(store, 1000);
    const all = await store.loadAll({ applyTombstones: false });
    assert.equal(all.events.length, 1000);
    const monthly = await storage.getItem(openingStatsBatchKey('2024-06'));
    assert.ok(monthly);
    assert.equal(await storage.getItem(openingStatsBatchPartKey('2024-06', 0)), null);
    assert.ok(monthly!.length < OPENING_STATS_SOFT_MAX_BYTES);
  });

  it('shards 10_000 events and preserves every id', async () => {
    const storage = new MemoryKeyValueStorage();
    const store = new OpeningStatsStore(storage);
    await appendMany(store, 10_000);
    const all = await store.loadAll({ applyTombstones: false });
    assert.equal(all.events.length, 10_000);
    const ids = new Set(all.events.map((e) => e.id));
    assert.equal(ids.size, 10_000);
    const keys = await listOpeningStatsBatchKeysFromStorage(storage);
    assert.ok(keys.some((k) => k.includes('.p0.')));
    const part0 = await storage.getItem(openingStatsBatchPartKey('2024-06', 0));
    assert.ok(part0);
    assert.ok(part0!.length <= OPENING_STATS_SOFT_MAX_BYTES);
  });

  it('handles 50_000 events across parts without truncation', async () => {
    const storage = new MemoryKeyValueStorage();
    const store = new OpeningStatsStore(storage);
    const events = Array.from({ length: 50_000 }, (_, i) => makeEvent(i));
    await store.writeMonthSnapshot({
      schemaVersion: 1,
      month: '2024-06',
      events,
      sessions: [makeSession('s-50k', events.slice(0, 10).map((e) => e.id))],
      updatedAt: '2024-06-01T12:00:00.000Z',
    });
    store.discardCached();
    const all = await store.loadAll({ applyTombstones: false });
    assert.equal(all.events.length, 50_000);
    assert.equal(new Set(all.events.map((e) => e.id)).size, 50_000);
    const keys = await listOpeningStatsBatchKeysFromStorage(storage);
    assert.ok(keys.some((k) => k.includes('.p')));
  });

  it('handles 100_000 events with multi-month history', async () => {
    const storage = new MemoryKeyValueStorage();
    const store = new OpeningStatsStore(storage);
    const jan = Array.from({ length: 60_000 }, (_, i) => makeEvent(i, '2024-01-15'));
    const feb = Array.from({ length: 40_000 }, (_, i) =>
      makeEvent(100_000 + i, '2024-02-15'),
    );
    await store.writeMonthSnapshot({
      schemaVersion: 1,
      month: '2024-01',
      events: jan,
      sessions: [makeSession('s-jan', ['e0'], '2024-01-15')],
      updatedAt: '2024-01-15T12:00:00.000Z',
    });
    await store.writeMonthSnapshot({
      schemaVersion: 1,
      month: '2024-02',
      events: feb,
      sessions: [makeSession('s-feb', ['e100000'], '2024-02-15')],
      updatedAt: '2024-02-15T12:00:00.000Z',
    });
    store.discardCached();
    const all = await store.loadAll({ applyTombstones: false });
    assert.equal(all.events.length, 100_000);
    assert.ok(all.meta.batchMonths.includes('2024-01'));
    assert.ok(all.meta.batchMonths.includes('2024-02'));
  });

  it('shards particularly large events by byte budget before event soft-max', async () => {
    const pad = 'X'.repeat(2_000);
    assert.equal(
      shouldShardOpeningStatsBatch({
        eventCount: 1_000,
        approxBytes: OPENING_STATS_SOFT_MAX_BYTES,
      }),
      true,
    );
    const storage = new MemoryKeyValueStorage();
    const store = new OpeningStatsStore(storage);
    // Far fewer than 8000 events, but each is huge → must shard by bytes.
    await appendMany(store, 1_200, { pad });
    const keys = await listOpeningStatsBatchKeysFromStorage(storage);
    assert.ok(
      keys.some((k) => k.includes('.p')),
      `expected part keys, got ${keys.join(',')}`,
    );
    const all = await store.loadAll({ applyTombstones: false });
    assert.equal(all.events.length, 1_200);
    for (const key of keys.filter((k) => k.includes('.p'))) {
      const raw = await storage.getItem(key);
      assert.ok(raw);
      assert.ok(
        raw!.length <= OPENING_STATS_SOFT_MAX_BYTES,
        `${key} is ${raw!.length} bytes > soft max`,
      );
    }
  });

  it('survives interrupt mid-migration and resumes without loss/dupes', async () => {
    const storage = new MemoryKeyValueStorage();
    const store = new OpeningStatsStore(storage);
    await appendMany(store, OPENING_STATS_SOFT_MAX_EVENTS + 500);
    // Simulate interrupt: part 0 present, meta partCount incomplete, monthly still full.
    const part0 = await storage.getItem(openingStatsBatchPartKey('2024-06', 0));
    assert.ok(part0);
    // Corrupt meta to under-report parts, then rediscover via getAllKeys.
    const metaRaw = await storage.getItem('anychess.openingStats.meta.v1');
    assert.ok(metaRaw);
    const meta = JSON.parse(metaRaw!);
    meta.batchParts = { '2024-06': 1 };
    await storage.setItem('anychess.openingStats.meta.v1', JSON.stringify(meta));

    const store2 = new OpeningStatsStore(storage);
    store2.discardCached();
    const all = await store2.loadAll({ applyTombstones: false });
    assert.equal(new Set(all.events.map((e) => e.id)).size, all.events.length);
    assert.ok(all.events.length >= OPENING_STATS_SOFT_MAX_EVENTS);
  });

  it('merges remote monthly + local parts without losing ids', () => {
    const localPart = JSON.stringify({
      schemaVersion: 1,
      month: '2024-06',
      events: [makeEvent(1), makeEvent(2)],
      sessions: [makeSession('s1', ['e1', 'e2'])],
      updatedAt: '2024-06-01T12:00:00.000Z',
    });
    const remoteMonthly = JSON.stringify({
      schemaVersion: 1,
      month: '2024-06',
      events: [makeEvent(2), makeEvent(3)],
      sessions: [makeSession('s1', ['e2', 'e3'])],
      updatedAt: '2024-06-01T13:00:00.000Z',
    });
    const merged = JSON.parse(
      mergeOpeningStatsBatchPayload(localPart, remoteMonthly, '2024-06')!,
    );
    assert.equal(merged.events.length, 3);
    assert.deepEqual(
      merged.events.map((e: { id: string }) => e.id).sort(),
      ['e1', 'e2', 'e3'],
    );
  });

  it('merges meta batchParts with max part count', () => {
    const a = JSON.stringify({
      schemaVersion: 1,
      batchMonths: ['2024-06'],
      batchParts: { '2024-06': 2 },
      tombstones: [],
      updatedAt: '2024-06-01T10:00:00.000Z',
    });
    const b = JSON.stringify({
      schemaVersion: 1,
      batchMonths: ['2024-06', '2024-07'],
      batchParts: { '2024-06': 5 },
      tombstones: [],
      updatedAt: '2024-06-01T11:00:00.000Z',
    });
    const merged = JSON.parse(mergeOpeningStatsMetaPayload(a, b)!);
    assert.equal(merged.batchParts['2024-06'], 5);
    assert.deepEqual(merged.batchMonths, ['2024-06', '2024-07']);
  });

  it('keeps legacy monthly-only documents loadable', async () => {
    const storage = new MemoryKeyValueStorage();
    await storage.setItem(
      'anychess.openingStats.meta.v1',
      JSON.stringify({
        schemaVersion: 1,
        batchMonths: ['2023-12'],
        tombstones: [],
        updatedAt: '2023-12-01T00:00:00.000Z',
      }),
    );
    await storage.setItem(
      openingStatsBatchKey('2023-12'),
      JSON.stringify({
        schemaVersion: 1,
        month: '2023-12',
        events: [makeEvent(9, '2023-12-01')],
        sessions: [makeSession('legacy', ['e9'], '2023-12-01')],
        updatedAt: '2023-12-01T00:00:00.000Z',
      }),
    );
    const store = new OpeningStatsStore(storage);
    const all = await store.loadAll({ applyTombstones: false });
    assert.equal(all.events.length, 1);
    assert.equal(all.events[0]!.id, 'e9');
  });
});
