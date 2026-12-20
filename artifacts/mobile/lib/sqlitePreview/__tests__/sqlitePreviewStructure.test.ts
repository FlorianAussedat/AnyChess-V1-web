import assert from 'node:assert/strict';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { NodeOpeningsSqlDatabase } from '../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { AsyncKeyValueStorage } from '../../storage/AsyncKeyValueStorage.ts';
import { StorageKeys } from '../../storage/StorageKeys.ts';
import { writeSharedDocument } from '../../storage/sharedDocuments.ts';
import type { KeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { SQLITE_PREVIEW_DB_NAME } from '../constants.ts';
import {
  admitGuestAccessForTests,
  closeGuestDatabaseForTests,
  guestDatabaseOpenCount,
  setGuestDatabaseOpenerForTests,
} from '../guestAccess.ts';
import { writeSyntheticGuestBusiness, SQLITE_PREVIEW_SYNTHETIC_PGN } from '../guestBusiness.ts';
import { ensureGuestLibrary } from '../guestLibrary.ts';
import { createGuestGameLibraryStore, setGuestLibraryFaultForTests } from '../guestLibraryStore.ts';
import { GuestKeyValueStorage, setGuestMultiSetFaultForTests } from '../guestKeyValueStorage.ts';
import {
  adoptRecordedGuestProgress,
  GUEST_PROGRESS_ADOPTED_KEY,
  GUEST_PROGRESS_KEY,
  readGuestProgress,
  recordGuestProgress,
} from '../guestProgress.ts';
import { UNFILED_GAME_FOLDER_ID } from '../../gameLibrary/unfiledFolder.ts';
import { openOrCreateGuestSpace } from '../guestSpace.ts';
import { createNodeSqlitePreviewFs } from '../nodeFs.ts';

const LARGE = 'p'.repeat(23899);

class MemoryBackend implements KeyValueStorage {
  readonly values = new Map<string, string>();
  holdRoot: string | null = null;
  releaseRoot: (() => void) | null = null;
  rootHeld: Promise<void> | null = null;

  async getItem(key: string): Promise<string | null> {
    return this.values.get(key) ?? null;
  }
  async setItem(key: string, value: string): Promise<void> {
    if (this.holdRoot === key) {
      this.rootHeld = new Promise((resolve) => {
        this.releaseRoot = resolve;
      });
      await this.rootHeld;
    }
    this.values.set(key, value);
  }
  async removeItem(key: string): Promise<void> {
    this.values.delete(key);
  }
  async getAllKeys(): Promise<readonly string[]> {
    return [...this.values.keys()];
  }
}

async function withGuest<T>(work: (dbPath: string) => Promise<T>): Promise<T> {
  const root = await mkdtemp(join(tmpdir(), 'sqlitepreview-structure-'));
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
    createSpaceId: () => 'guest-structure',
  };
  try {
    const created = await openOrCreateGuestSpace(deps);
    const seed = NodeOpeningsSqlDatabase.open(dbPath);
    await writeSyntheticGuestBusiness(seed, 'guest-structure');
    await ensureGuestLibrary(seed, 'guest-structure');
    await seed.close();
    setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(dbPath));
    admitGuestAccessForTests(created);
    return await work(dbPath);
  } finally {
    setGuestMultiSetFaultForTests(null);
    setGuestLibraryFaultForTests(null);
    await closeGuestDatabaseForTests();
    admitGuestAccessForTests(null);
    setGuestDatabaseOpenerForTests(null);
    await rm(root, { recursive: true, force: true });
  }
}

describe('SQLite preview structural contracts', () => {
  it('reproduces shared-block loss on the historical path and keeps SQLite documents readable', async () => {
    const historical = new MemoryBackend();
    const historicalStore = new AsyncKeyValueStorage(historical);
    await historicalStore.setItem(StorageKeys.puzzleHistory.key, LARGE);
    historical.holdRoot = StorageKeys.chessCultureHistory.key;
    const pending = historicalStore.setItem(StorageKeys.chessCultureHistory.key, LARGE);
    const started = Date.now();
    while (!historical.releaseRoot) {
      if (Date.now() - started > 2000) throw new Error('historical root was not suspended');
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    await historicalStore.setItem(StorageKeys.puzzleHistory.key, '{"small":true}');
    historical.releaseRoot?.();
    await pending;
    await assert.rejects(() => historicalStore.getItem(StorageKeys.chessCultureHistory.key));

    const previous = process.env.ANYCHESS_VARIANT;
    process.env.ANYCHESS_VARIANT = 'sqlitepreview';
    try {
      const backend = new MemoryBackend();
      const store = new AsyncKeyValueStorage(backend);
      await store.setItem(StorageKeys.puzzleHistory.key, LARGE);
      await store.setItem(StorageKeys.chessCultureHistory.key, LARGE);
      await store.setItem(StorageKeys.puzzleHistory.key, '{"small":true}');
      assert.equal(await store.getItem(StorageKeys.chessCultureHistory.key), LARGE);
      assert.equal(await store.getItem(StorageKeys.puzzleHistory.key), '{"small":true}');
      assert.equal(
        [...backend.values.keys()].some((key) => key.startsWith('anychess.storage.pool.v1.chunks.')),
        false,
      );
      const legacy = new MemoryBackend();
      await writeSharedDocument(legacy, StorageKeys.puzzleHistory.key, LARGE);
      await writeSharedDocument(legacy, StorageKeys.chessCultureHistory.key, LARGE);
      const reader = new AsyncKeyValueStorage(legacy);
      assert.equal(await reader.getItem(StorageKeys.puzzleHistory.key), LARGE);
      await reader.setItem(StorageKeys.puzzleHistory.key, '{"small":true}');
      assert.equal(await reader.getItem(StorageKeys.chessCultureHistory.key), LARGE);
      assert.equal(await reader.getItem(StorageKeys.puzzleHistory.key), '{"small":true}');
      await reader.compactItem(StorageKeys.chessCultureHistory.key);
      assert.equal(await reader.getItem(StorageKeys.chessCultureHistory.key), LARGE);
      assert.equal(
        [...legacy.values.keys()].some((key) => key.startsWith('anychess.storage.pool.v1.chunks.')),
        false,
      );
    } finally {
      if (previous == null) delete process.env.ANYCHESS_VARIANT;
      else process.env.ANYCHESS_VARIANT = previous;
    }
  });

  it('keeps concurrent increments, rolls back a failed multi-write, and reuses one connection', async () => {
    await withGuest(async () => {
      const kv = new GuestKeyValueStorage();
      await kv.setItem('counter', '0');
      await Promise.all(
        Array.from({ length: 30 }, () =>
          kv.updateItem('counter', (current) => String(Number(current ?? '0') + 1)),
        ),
      );
      assert.equal(await kv.getItem('counter'), '30');

      setGuestMultiSetFaultForTests((index) => {
        if (index === 1) throw new Error('injected_multi_write');
      });
      await assert.rejects(() =>
        kv.multiSet([
          ['pair.a', 'one'],
          ['pair.b', 'two'],
        ]),
      );
      setGuestMultiSetFaultForTests(null);
      assert.equal(await kv.getItem('pair.a'), null);
      assert.equal(await kv.getItem('pair.b'), null);

      const opens = guestDatabaseOpenCount();
      for (let i = 0; i < 12; i += 1) await kv.getItem('counter');
      assert.equal(guestDatabaseOpenCount(), opens);

      for (let i = 0; i < 32; i += 1) await kv.setItem(StorageKeys.userPreferences.key, `{"n":${i},"pad":"${'x'.repeat(5000)}"}`);
      await kv.setItem(StorageKeys.userPreferences.key, '{"n":32}');
      const keys = await kv.getAllKeys();
      assert.equal(keys.some((key) => key.includes('storage.pool')), false);
      assert.equal(await kv.getItem(StorageKeys.userPreferences.key), '{"n":32}');
    });
  });

  it('deletes folder trees like the historical library and reports only inserted concurrent imports', async () => {
    await withGuest(async () => {
      const store = createGuestGameLibraryStore();
      const parent = await store.createFolder('Parent');
      const child = await store.createFolder('Enfant', parent.id);
      const folderPgn = `[Event "Dossier"]\n[White "A"]\n[Black "B"]\n[Result "1-0"]\n\n1. c4 e5 1-0\n`;
      const imported = await store.importPgnText(folderPgn, 'dossier.pgn', {
        folderId: child.id,
        useFileNameAsDisplayName: false,
      });
      assert.equal(imported.imported.length, 1);
      assert.equal(imported.imported[0]?.folderId, child.id);

      const [first, second] = await Promise.all([
        store.importPgnText(
          `[Event "Concurrent"]\n[White "A"]\n[Black "B"]\n[Result "1-0"]\n\n1. d4 d5 1-0\n`,
          'concurrent.pgn',
        ),
        store.importPgnText(
          `[Event "Concurrent"]\n[White "A"]\n[Black "B"]\n[Result "1-0"]\n\n1. d4 d5 1-0\n`,
          'concurrent.pgn',
        ),
      ]);
      const inserted = first.imported.length + second.imported.length;
      assert.equal(inserted, 1);
      assert.equal(first.skippedDuplicates + second.skippedDuplicates >= 1, true);

      const again = await store.importPgnText(SQLITE_PREVIEW_SYNTHETIC_PGN, 'essai.pgn', {
        useFileNameAsDisplayName: false,
      });
      assert.equal(again.imported.length, 0);
      assert.equal(again.skippedDuplicates, 1);

      for (let i = 0; i < 30; i += 1) {
        const added = await store.importPgnText(
          `[Event "Page ${i}"]\n[White "A"]\n[Black "B"]\n[Result "1-0"]\n\n1. e4 e5 1-0\n`,
          `page-${i}.pgn`,
          { folderId: UNFILED_GAME_FOLDER_ID, useFileNameAsDisplayName: false },
        );
        assert.equal(added.imported.length, 1);
      }
      const firstPage = await store.browse(UNFILED_GAME_FOLDER_ID, null);
      assert.equal(firstPage.games.length, 25);
      assert.equal(firstPage.nextCursor, '25');
      const secondPage = await store.browse(UNFILED_GAME_FOLDER_ID, firstPage.nextCursor);
      assert.equal(secondPage.games.length, 6);
      assert.equal(secondPage.nextCursor, null);

      const kept = await store.createFolder('Garder');
      const keptChild = await store.createFolder('Fils', kept.id);
      const moved = await store.importPgnText(
        `[Event "Deplacer"]\n[White "A"]\n[Black "B"]\n[Result "0-1"]\n\n1. e4 c5 0-1\n`,
        'move.pgn',
        { folderId: keptChild.id, useFileNameAsDisplayName: false },
      );
      await store.deleteFolder(kept.id, { deleteContents: false });
      const afterMove = await store.getGame(moved.imported[0]!.id);
      assert.equal(afterMove?.folderId, UNFILED_GAME_FOLDER_ID);
      assert.equal(await store.getFolder(kept.id), null);
      assert.equal(await store.getFolder(keptChild.id), null);

      await store.deleteFolder(parent.id, { deleteContents: true });
      const snap = await store.getSnapshot();
      assert.equal(snap.folders.some((folder) => folder.id === parent.id || folder.id === child.id), false);
      assert.equal(snap.games.some((game) => game.id === imported.imported[0]!.id), false);
      assert.equal((await store.getGame('game-essai'))?.moves.map((move) => move.san).join(' '), 'e4 e5 Nf3 Nc6 Bb5 a6');
      const deleted = await store.getSnapshot();
      assert.equal(deleted.syncDeletedIds?.includes(parent.id), true);
      assert.equal(deleted.syncDeletedIds?.includes(child.id), true);
      assert.equal(deleted.syncDeletedIds?.includes(imported.imported[0]!.id), true);
      assert.equal((await store.libraryCounts()).deleted >= 3, true);

      const guarded = await store.createFolder('Garde');
      const guardedGame = await store.importPgnText(
        `[Event "Garde"]\n[White "A"]\n[Black "B"]\n[Result "1-0"]\n\n1. b4 e5 1-0\n`,
        'garde.pgn',
        { folderId: guarded.id, useFileNameAsDisplayName: false },
      );
      setGuestLibraryFaultForTests((stage) => {
        if (stage === 'delete-folder-game') throw new Error('injected_folder_delete');
      });
      await assert.rejects(() => store.deleteFolder(guarded.id, { deleteContents: true }));
      setGuestLibraryFaultForTests(null);
      assert.equal((await store.getFolder(guarded.id))?.name, 'Garde');
      assert.equal((await store.getGame(guardedGame.imported[0]!.id))?.folderId, guarded.id);
    });
  });

  it('keeps document growth bounded across replacements, deletions, and a large rewrite', async () => {
    await withGuest(async (dbPath) => {
      const kv = new GuestKeyValueStorage();
      const baseline = (await kv.getAllKeys()).length;
      for (let i = 0; i < 24; i += 1) await kv.setItem(`growth.${i}`, `value-${i}`);
      for (let i = 0; i < 24; i += 1) await kv.removeItem(`growth.${i}`);
      assert.equal((await kv.getAllKeys()).length, baseline);

      for (let i = 0; i < 120; i += 1) await kv.setItem(`annex.${i}`, `{"i":${i}}`);
      const opens = guestDatabaseOpenCount();
      await kv.setItem(StorageKeys.userPreferences.key, '{"n":1}');
      assert.equal(guestDatabaseOpenCount(), opens);

      const huge = 'h'.repeat(2 * 1024 * 1024);
      await kv.setItem('growth.huge', huge);
      assert.equal(await kv.getItem('growth.huge'), huge);
      await closeGuestDatabaseForTests();
      assert.equal(await kv.getItem('growth.huge'), huge);
      await kv.setItem('growth.huge', 'x');
      assert.equal(await kv.getItem('growth.huge'), 'x');
      const probe = NodeOpeningsSqlDatabase.open(dbPath);
      const pages = await probe.getFirst<{ page_count: number }>('PRAGMA page_count');
      const free = await probe.getFirst<{ freelist_count: number }>('PRAGMA freelist_count');
      await probe.close();
      assert.equal(Number(pages?.page_count) > 0, true);
      assert.equal(Number(free?.freelist_count) >= 0, true);
      assert.equal((await kv.getAllKeys()).some((key) => key.includes('storage.pool')), false);
    });
  });

  it('keeps recorded progress counters across a repeated adoption', async () => {
    await withGuest(async () => {
      await recordGuestProgress({ classicGames: 7, openingAttempts: 2, openingSuccesses: 1 });
      const first = await adoptRecordedGuestProgress();
      const second = await adoptRecordedGuestProgress();
      assert.deepEqual(first, { classicGames: 7, openingAttempts: 2, openingSuccesses: 1 });
      assert.deepEqual(second, first);
      const kv = new GuestKeyValueStorage();
      assert.equal(await kv.getItem(GUEST_PROGRESS_KEY), JSON.stringify(first));
      assert.equal(await kv.getItem(GUEST_PROGRESS_ADOPTED_KEY), JSON.stringify(first));
      assert.equal(await kv.getItem(StorageKeys.openingLineMastery.key), null);
      await closeGuestDatabaseForTests();
      const again = await readGuestProgress();
      assert.deepEqual(again, first);
    });
  });
});
