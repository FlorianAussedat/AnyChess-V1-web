/**
 * Concurrent puzzle streaks survive SQLite close and reopen.
 * A failed write stays visible to the caller. Owners stay isolated.
 * Fictional accounts and temporary files only.
 */
import assert from 'node:assert/strict';
import { mkdtemp, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { NodeOpeningsSqlDatabase } from '../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { bindOpeningsSqliteDatabase } from '../../openingsSqlite/openingsDbSingleton.ts';
import { puzzleHistoryStorage } from '../../puzzles/PuzzleHistoryStorage.ts';
import { puzzleStreakStore } from '../../puzzles/PuzzleStreakStore.ts';
import { PuzzleAttemptPersistence } from '../../puzzles/puzzleAttemptPersistence.ts';
import type { PuzzleHistoryRecord } from '../../puzzles/types.ts';
import { StorageKeys } from '../../storage/StorageKeys.ts';
import { SQLITE_PREVIEW_DB_NAME } from '../constants.ts';
import { writeSyntheticGuestBusiness } from '../guestBusiness.ts';
import { openOrCreateGuestSpace } from '../guestSpace.ts';
import { createNodeSqlitePreviewFs } from '../nodeFs.ts';
import {
  acquireGuestDatabase,
  admitGuestAccessForTests,
  bindSqlitePreviewDatabaseOpener,
  closeGuestDatabaseForTests,
  setGuestDatabaseOpenerForTests,
} from '../guestAccess.ts';
import { GuestKeyValueStorage } from '../guestKeyValueStorage.ts';
import { createAccountSpace } from '../accountSpace.ts';
import { accountDatabaseName } from '../ownerFiles.ts';
import { requireActiveOwnerSession } from '../ownerSessionContext.ts';
import { installOwnerPrivateStores } from '../ownerPrivateStores.ts';
import { removeSqlitePreviewTempRoot } from './sqlitePreviewTempRoot.ts';

function record(id: string): PuzzleHistoryRecord {
  return {
    puzzleId: id,
    playedAt: '2026-12-23T00:00:00.000Z',
    solved: true,
    solvedWithoutHelp: true,
    firstAttemptSuccess: true,
    wrongChessMoves: 0,
    recognitionFailures: 0,
    solutionRequested: false,
    themes: [],
    rating: 1200,
  };
}

function kv(path: string, key: string): string | null {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const row = db.prepare('SELECT value FROM kv_docs WHERE key = ?').get(key) as { value: string } | undefined;
    return row?.value ?? null;
  } finally {
    db.close();
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

function space(owner: string, spaceId: string) {
  return {
    status: 'reopened' as const,
    spaceId,
    owner,
    origin: 'native_blank_v1',
    generation: '1',
    reason: null,
    empty: false,
  };
}

async function world() {
  const root = await mkdtemp(join(tmpdir(), 'sqlitepreview-puzzle-streak-'));
  const guestPath = join(root, SQLITE_PREVIEW_DB_NAME);
  const owner = 'acct-abababababab';
  const accountPath = join(root, accountDatabaseName(owner));
  const deps = {
    fs: createNodeSqlitePreviewFs(join(root, 'markers')),
    databasePresence: async () => ((await exists(guestPath)) ? ('present' as const) : ('absent' as const)),
    openDatabase: async () => NodeOpeningsSqlDatabase.open(guestPath),
    createSpaceId: () => 'guest-space',
  };
  assert.equal((await openOrCreateGuestSpace(deps)).status, 'created');
  const guest = NodeOpeningsSqlDatabase.open(guestPath);
  await writeSyntheticGuestBusiness(guest, 'guest-space');
  await guest.close();
  const account = NodeOpeningsSqlDatabase.open(accountPath);
  await createAccountSpace(account, owner, 'account-space');
  await account.close();
  return { root, guestPath, accountPath, owner };
}

async function admit(path: string, owner: string, spaceId: string) {
  bindSqlitePreviewDatabaseOpener(async () => NodeOpeningsSqlDatabase.open(path));
  admitGuestAccessForTests(space(owner, spaceId));
  bindOpeningsSqliteDatabase(await acquireGuestDatabase());
  installOwnerPrivateStores(requireActiveOwnerSession());
}

describe('SQLite preview puzzle streaks', { concurrency: false }, () => {
  it('keeps concurrent streaks after reopen and retries only the unsaved part', async () => {
    const files = await world();
    const original = GuestKeyValueStorage.prototype.updateItem;
    try {
      setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(files.guestPath));
      await admit(files.guestPath, 'guest', 'guest-space');
      await Promise.all([1, 2, 3, 4].map(() => puzzleStreakStore.recordResult('band', true)));
      await puzzleHistoryStorage.appendHistory(record('g1'));
      await closeGuestDatabaseForTests();

      const stored = JSON.parse(kv(files.guestPath, StorageKeys.puzzleStreaks.key) ?? '{}') as {
        currentByBand?: Record<string, number>;
        bestByBand?: Record<string, number>;
      };
      assert.equal(stored.currentByBand?.band, 4);
      assert.equal(stored.bestByBand?.band, 4);

      await admit(files.guestPath, 'guest', 'guest-space');
      const reopened = await puzzleStreakStore.getSnapshot();
      assert.equal(reopened.currentByBand.band, 4);
      assert.equal(reopened.bestByBand.band, 4);

      GuestKeyValueStorage.prototype.updateItem = async function (key, update) {
        if (key === StorageKeys.puzzleStreaks.key) throw new Error('disk_full');
        return original.call(this, key, update);
      };
      const persistence = new PuzzleAttemptPersistence();
      persistence.enqueue({
        history: record('partial'),
        streak: { bandId: 'band', solved: true },
        appendHistory: puzzleHistoryStorage.appendHistory,
        recordResult: puzzleStreakStore.recordResult,
      });
      const failed = await persistence.flush();
      assert.equal(failed.failed, true);
      assert.equal(failed.historySaved, true);
      assert.equal(failed.streakSaved, false);
      assert.equal((await puzzleStreakStore.getSnapshot()).currentByBand.band, 4);
      assert.equal((await puzzleHistoryStorage.getHistory()).some((item) => item.puzzleId === 'partial'), true);

      GuestKeyValueStorage.prototype.updateItem = original;
      const retried = await persistence.flush();
      assert.equal(retried.failed, false);
      assert.equal((await puzzleStreakStore.getSnapshot()).currentByBand.band, 5);
      assert.equal((await puzzleHistoryStorage.getHistory()).filter((item) => item.puzzleId === 'partial').length, 1);

      await closeGuestDatabaseForTests();
      await admit(files.accountPath, files.owner, 'account-space');
      assert.deepEqual(await puzzleStreakStore.getSnapshot(), { currentByBand: {}, bestByBand: {} });
      assert.deepEqual(await puzzleHistoryStorage.getHistory(), []);
      await puzzleStreakStore.recordResult('band', true);
      await closeGuestDatabaseForTests();
      assert.equal(JSON.parse(kv(files.guestPath, StorageKeys.puzzleStreaks.key) ?? '{}').currentByBand.band, 5);
      assert.equal(JSON.parse(kv(files.accountPath, StorageKeys.puzzleStreaks.key) ?? '{}').currentByBand.band, 1);

      await admit(files.guestPath, 'guest', 'guest-space');
      const recordFromGuest = puzzleStreakStore.recordResult;
      await closeGuestDatabaseForTests();
      admitGuestAccessForTests(null);
      await assert.rejects(async () => recordFromGuest('band', true), /sqlitepreview_stale_session/);
      await admit(files.accountPath, files.owner, 'account-space');
      assert.equal((await puzzleStreakStore.getSnapshot()).currentByBand.band, 1);
    } finally {
      GuestKeyValueStorage.prototype.updateItem = original;
      admitGuestAccessForTests(null);
      setGuestDatabaseOpenerForTests(null);
      await closeGuestDatabaseForTests();
      await removeSqlitePreviewTempRoot(files.root);
    }
  });
});
