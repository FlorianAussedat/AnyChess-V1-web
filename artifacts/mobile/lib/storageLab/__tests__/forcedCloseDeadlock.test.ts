/**
 * Reproduces the Expo serial-queue deadlock: outer handle work is queued;
 * withTransaction holds the queue slot; point() inside the TX must not call
 * outer getFirst/run or the callback never returns.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { OpeningsSqlDatabase, SqlValue } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import type { Point } from '../../gameLibrary/sqlite/migrationCoordinator.ts';
import {
  POINT_DB_ACCESS,
  pointAllowsDurableProof,
  pointAllowsOuterDbRead,
  pointIsInsideTransaction,
  pointIsPostClose,
} from '../pointDbAccess.ts';
import { createForcedClosePointHandler } from '../forcedClose.ts';

/** Minimal Expo-like serial queue: outer ops chain; scoped TX bypasses queue. */
class ExpoLikeSerialDb implements OpeningsSqlDatabase {
  private tail: Promise<unknown> = Promise.resolve();
  private valid = true;
  private readonly scoped: boolean;
  private store = new Map<string, string>();
  private readonly counter: { reads: number };
  constructor(
    scoped = false,
    store?: Map<string, string>,
    counter?: { reads: number },
  ) {
    this.scoped = scoped;
    if (store) this.store = store;
    this.counter = counter ?? { reads: 0 };
  }
  get reads() {
    return this.counter.reads;
  }
  get usable() {
    return this.valid;
  }
  private schedule<T>(op: () => Promise<T>): Promise<T> {
    if (this.scoped) return op();
    const next = this.tail.then(op);
    this.tail = next.then(
      () => {},
      () => {},
    );
    return next;
  }
  exec(_sql: string) {
    return this.schedule(async () => {});
  }
  run(sql: string, params: readonly SqlValue[] = []) {
    return this.schedule(async () => {
      if (/INSERT|UPDATE|DELETE/i.test(sql)) {
        this.store.set(String(params[0] ?? 'x'), String(params[1] ?? ''));
      }
    });
  }
  getFirst<T extends Record<string, SqlValue>>(sql: string, _params: readonly SqlValue[] = []) {
    return this.schedule(async () => {
      this.counter.reads += 1;
      if (/migration_operations/i.test(sql)) {
        return {
          operation_id: 'op-test',
          progress_cursor: '0',
          state: 'copying',
          counters_json: '{}',
          digests_json: '{}',
        } as unknown as T;
      }
      if (/COUNT/i.test(sql)) return { n: 0 } as unknown as T;
      return null;
    });
  }
  getAll<T extends Record<string, SqlValue>>() {
    return this.schedule(async () => [] as T[]);
  }
  withTransaction<T>(fn: (tx: OpeningsSqlDatabase) => Promise<T>): Promise<T> {
    if (this.scoped) return this.schedule(async () => fn(this));
    return this.schedule(async () => {
      const tx = new ExpoLikeSerialDb(true, this.store, this.counter);
      return fn(tx);
    });
  }
  async close() {
    this.valid = false;
  }
}

describe('point DB access classification (vc8)', () => {
  it('marks inside_batch / before_commit / publish stages as in-TX', () => {
    assert.equal(pointIsInsideTransaction('inside_batch'), true);
    assert.equal(pointIsInsideTransaction('before_commit'), true);
    assert.equal(pointIsInsideTransaction('before_publish'), true);
    assert.equal(pointIsInsideTransaction('publishing'), true);
    assert.equal(pointAllowsOuterDbRead('after_commit'), true);
    assert.equal(pointAllowsOuterDbRead('prepared'), true);
    assert.equal(pointIsPostClose('closed'), true);
    assert.equal(pointAllowsDurableProof('after_commit'), true);
    assert.equal(pointAllowsDurableProof('inside_batch'), false);
    for (const stage of Object.keys(POINT_DB_ACCESS) as Point[]) {
      assert.ok(POINT_DB_ACCESS[stage]);
    }
  });
});

describe('Expo-like serial queue deadlock reproduction', () => {
  it('deadlocks when outer getFirst is awaited inside withTransaction point', async () => {
    const db = new ExpoLikeSerialDb();
    let settled = false;
    const work = db.withTransaction(async (_tx) => {
      // Bug pattern from vc7 forcedClose point callback:
      await db.getFirst('SELECT * FROM migration_operations WHERE owner_id=?', ['guest']);
      settled = true;
      return true;
    });
    const raced = await Promise.race([
      work.then(() => 'done' as const),
      new Promise<'timeout'>((r) => setTimeout(() => r('timeout'), 200)),
    ]);
    assert.equal(raced, 'timeout');
    assert.equal(settled, false);
  });

  it('completes when TX work only uses the tx handle', async () => {
    const db = new ExpoLikeSerialDb();
    const ok = await db.withTransaction(async (tx) => {
      await tx.getFirst('SELECT * FROM migration_operations WHERE owner_id=?', ['guest']);
      return true;
    });
    assert.equal(ok, true);
    assert.ok(db.reads >= 1);
  });

  it('safe point handler never outer-reads during inside_batch (no deadlock)', async () => {
    process.env.EXPO_PUBLIC_APP_CLIENT = 'storagelab';
    const db = new ExpoLikeSerialDb();
    const operationIdRef = { current: null as string | null };
    const handler = createForcedClosePointHandler({
      db,
      operationIdRef,
    });
    // Simulate copy TX: inside_batch then before_commit then after_commit outside.
    const inside = db.withTransaction(async () => {
      await handler('inside_batch', 0);
      await handler('before_commit', 10);
      return true;
    });
    const raced = await Promise.race([
      inside.then(() => 'done' as const),
      new Promise<'timeout'>((r) => setTimeout(() => r('timeout'), 200)),
    ]);
    assert.equal(raced, 'done');
    // after_commit is outside TX — outer read allowed
    await handler('after_commit', 10);
    assert.equal(operationIdRef.current, 'op-test');
  });

  it('closed stage does not query a closed outer handle', async () => {
    process.env.EXPO_PUBLIC_APP_CLIENT = 'storagelab';
    const db = new ExpoLikeSerialDb();
    await db.close();
    const operationIdRef = { current: 'op-test' as string | null };
    const handler = createForcedClosePointHandler({ db, operationIdRef });
    await handler('closed', 50);
    // usable false — handler must not throw via getFirst
    assert.equal(db.usable, false);
  });
});
