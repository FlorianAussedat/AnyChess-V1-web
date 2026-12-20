/**
 * vc6: Expo's outer SQLite queue is not reentrant. Node hides that by running
 * nested calls inline during a transaction. These tests use an Expo-style queue.
 */
import assert from 'node:assert/strict';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { NodeOpeningsSqlDatabase } from '../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import type { OpeningsSqlDatabase, SqlValue } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { bindOpeningsSqliteDatabase, resetOpeningsSqliteSingletonForTests } from '../../openingsSqlite/openingsDbSingleton.ts';
import { ensureOpeningsSchema } from '../../openingsSqlite/installOpeningsDdl.ts';
import { SqliteRepertoireStorage } from '../../repertoire/storage/SqliteRepertoireStorage.ts';
import { AsyncKeyValueStorage } from '../../storage/AsyncKeyValueStorage.ts';
import { handleActiveSessionBackConfirm } from '../../activitySessions/sessionBack.ts';
import {
  __setActivitySessionsStorageForTests,
  upsertActivitySession,
} from '../../activitySessions/ActivitySessionsStore.ts';
import { MemoryKeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { persistPgnImportVerified } from '../../gameLibrary/importPipeline.ts';
import { SQLITE_PREVIEW_DB_NAME } from '../constants.ts';
import {
  admitGuestAccessForTests,
  closeGuestDatabaseForTests,
  setGuestDatabaseOpenerForTests,
} from '../guestAccess.ts';
import { writeSyntheticGuestBusiness } from '../guestBusiness.ts';
import { ensureGuestLibrary } from '../guestLibrary.ts';
import { createGuestGameLibraryStore } from '../guestLibraryStore.ts';
import { GuestKeyValueStorage } from '../guestKeyValueStorage.ts';
import { openOrCreateGuestSpace } from '../guestSpace.ts';
import { createNodeSqlitePreviewFs } from '../nodeFs.ts';

class ExpoStyleDatabase implements OpeningsSqlDatabase {
  private tail = Promise.resolve();
  private readonly inner: NodeOpeningsSqlDatabase;
  private readonly scoped: boolean;
  nativeDatabasePath = null;

  constructor(inner: NodeOpeningsSqlDatabase, scoped = false) {
    this.inner = inner;
    this.scoped = scoped;
  }

  get usable() {
    return this.inner.usable;
  }

  private schedule<T>(operation: () => Promise<T>): Promise<T> {
    if (this.scoped) return operation();
    const next = this.tail.then(operation, operation);
    this.tail = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  exec(sql: string) {
    return this.schedule(() => this.inner.exec(sql));
  }
  run(sql: string, params: readonly SqlValue[] = []) {
    return this.schedule(() => this.inner.run(sql, params));
  }
  getFirst<T extends Record<string, SqlValue>>(sql: string, params: readonly SqlValue[] = []) {
    return this.schedule(() => this.inner.getFirst<T>(sql, params));
  }
  getAll<T extends Record<string, SqlValue>>(sql: string, params: readonly SqlValue[] = []) {
    return this.schedule(() => this.inner.getAll<T>(sql, params));
  }
  withTransaction<T>(fn: (tx: OpeningsSqlDatabase) => Promise<T>): Promise<T> {
    if (this.scoped) return fn(this);
    return this.schedule(async () => {
      await this.inner.exec('BEGIN IMMEDIATE');
      const tx = new ExpoStyleDatabase(this.inner, true);
      try {
        const result = await fn(tx);
        await this.inner.exec('COMMIT');
        return result;
      } catch (error) {
        await this.inner.exec('ROLLBACK');
        throw error;
      }
    });
  }
  close() {
    return this.inner.close();
  }
}

function within<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timeout:${label}`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

const previousVariant = process.env.ANYCHESS_VARIANT;
const previousClient = process.env.EXPO_PUBLIC_APP_CLIENT;

afterEach(() => {
  if (previousVariant === undefined) delete process.env.ANYCHESS_VARIANT;
  else process.env.ANYCHESS_VARIANT = previousVariant;
  if (previousClient === undefined) delete process.env.EXPO_PUBLIC_APP_CLIENT;
  else process.env.EXPO_PUBLIC_APP_CLIENT = previousClient;
});

async function withExpoGuest<T>(work: (db: ExpoStyleDatabase) => Promise<T>): Promise<T> {
  process.env.ANYCHESS_VARIANT = 'sqlitepreview';
  const root = await mkdtemp(join(tmpdir(), 'sqlitepreview-vc6-'));
  const dbPath = join(root, SQLITE_PREVIEW_DB_NAME);
  const deps = {
    fs: createNodeSqlitePreviewFs(join(root, 'markers')),
    databasePresence: async () => {
      try {
        await stat(dbPath);
        return 'present' as const;
      } catch {
        return 'absent' as const;
      }
    },
    openDatabase: async () => NodeOpeningsSqlDatabase.open(dbPath),
    createSpaceId: () => 'guest-vc6',
  };
  const created = await openOrCreateGuestSpace(deps);
  const seed = NodeOpeningsSqlDatabase.open(dbPath);
  await writeSyntheticGuestBusiness(seed, 'guest-vc6');
  await ensureGuestLibrary(seed, 'guest-vc6');
  await ensureOpeningsSchema(seed);
  await seed.close();

  let shared: ExpoStyleDatabase | null = null;
  setGuestDatabaseOpenerForTests(async () => {
    if (!shared) shared = new ExpoStyleDatabase(NodeOpeningsSqlDatabase.open(dbPath));
    return shared;
  });
  admitGuestAccessForTests(created);
  const db = (await (await import('../guestAccess.ts')).acquireGuestDatabase()) as ExpoStyleDatabase;
  bindOpeningsSqliteDatabase(db);
  try {
    return await work(db);
  } finally {
    await closeGuestDatabaseForTests();
    await resetOpeningsSqliteSingletonForTests();
    admitGuestAccessForTests(null);
    setGuestDatabaseOpenerForTests(null);
    await rm(root, { recursive: true, force: true });
  }
}

describe('SQLite Essai vc6 queue and navigation', () => {
  it('loads the openings repertoire, persists a session, and imports one PGN without wedging the Expo queue', async () => {
    await withExpoGuest(async (db) => {
      const identity = new AsyncKeyValueStorage(new GuestKeyValueStorage());
      const repertoire = new SqliteRepertoireStorage(async () => db, identity);

      const loadStarted = Date.now();
      const first = await within(repertoire.load(), 2000, 'repertoire-load');
      const loadMs = Date.now() - loadStarted;

      const reopenStarted = Date.now();
      const second = await within(repertoire.load(), 2000, 'repertoire-reopen');
      const reopenMs = Date.now() - reopenStarted;

      const persistStarted = Date.now();
      await within(
        identity.setItem('anychess.activitySessions.v1', '{"version":1,"sessions":{}}'),
        2000,
        'session-persist',
      );
      const persistMs = Date.now() - persistStarted;

      const library = createGuestGameLibraryStore();
      const pgn = '[Event "Paste"]\n[White "A"]\n[Black "B"]\n[Result "1-0"]\n\n1. e4 e5 1-0\n';
      const importStarted = Date.now();
      const imported = await within(
        persistPgnImportVerified({
          store: library,
          pgnText: pgn,
          fileName: 'pasted.pgn',
          source: 'pgn-paste',
        }),
        2000,
        'pgn-import',
      );
      const importMs = Date.now() - importStarted;
      const again = await within(
        persistPgnImportVerified({
          store: library,
          pgnText: pgn,
          fileName: 'pasted.pgn',
          source: 'pgn-paste',
        }),
        2000,
        'pgn-duplicate',
      );
      const snap = await library.getSnapshot();

      console.log(
        JSON.stringify({
          loadMs,
          reopenMs,
          persistMs,
          importMs,
          folders: first.folders.length,
          files: first.files.length,
          games: snap.games.length,
        }),
      );

      assert.equal(second.files.length, first.files.length);
      assert.equal(imported.report.saved, 1);
      assert.equal(again.report.duplicates, 1);
      assert.equal(again.report.saved, 0);
      assert.equal(snap.games.filter((game) => game.headers.event === 'Paste').length, 1);
      assert.ok(loadMs < 2000);
      assert.ok(reopenMs < 2000);
      assert.ok(importMs < 2000);
    });
  });

  it('keeps repertoire load, session persist, and import concurrent on the shared queue', async () => {
    await withExpoGuest(async (db) => {
      const identity = new AsyncKeyValueStorage(new GuestKeyValueStorage());
      const repertoire = new SqliteRepertoireStorage(async () => db, identity);
      const library = createGuestGameLibraryStore();
      const pgn = '[Event "Concurrent"]\n[White "C"]\n[Black "D"]\n[Result "0-1"]\n\n1. d4 d5 0-1\n';
      const started = Date.now();
      const [snap, , imported] = await within(
        Promise.all([
          repertoire.load(),
          identity.setItem('anychess.activitySessions.v1', '{"version":1,"sessions":{}}'),
          persistPgnImportVerified({
            store: library,
            pgnText: pgn,
            fileName: 'concurrent.pgn',
            source: 'pgn-paste',
          }),
        ]),
        3000,
        'concurrent-guest-ops',
      );
      const elapsed = Date.now() - started;
      console.log(JSON.stringify({ concurrentMs: elapsed, imported: imported.report.saved }));
      assert.ok(snap);
      assert.equal(imported.report.saved, 1);
    });
  });

  it('leaves a classic session even when the activity persist has not finished', async () => {
    process.env.ANYCHESS_VARIANT = 'sqlitepreview';
    const memory = new MemoryKeyValueStorage();
    let release: (() => void) | undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const hanging = {
      getItem: (key: string) => memory.getItem(key),
      setItem: async (key: string, value: string) => {
        await held;
        await memory.setItem(key, value);
      },
      removeItem: (key: string) => memory.removeItem(key),
    };
    __setActivitySessionsStorageForTests(memory);
    await upsertActivitySession({
      id: 'classic-live',
      kind: 'classic',
      modeId: 'classic',
      noun: 'partie',
      title: 'Partie',
      summary: 'en cours',
      route: '/classic',
      updatedAt: Date.now(),
      inProgress: true,
      payload: {},
    });
    __setActivitySessionsStorageForTests(hanging);

    let left = false;
    const started = Date.now();
    await within(
      handleActiveSessionBackConfirm('classic-live', () => {
        left = true;
      }),
      500,
      'classic-leave',
    );
    assert.equal(left, true);
    assert.ok(Date.now() - started < 500);
    release?.();
    __setActivitySessionsStorageForTests(new MemoryKeyValueStorage());
  });
});
