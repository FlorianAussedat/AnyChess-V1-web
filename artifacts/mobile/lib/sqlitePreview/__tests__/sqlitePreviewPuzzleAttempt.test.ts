/**
 * A finished puzzle attempt commits in one SQLite transaction.
 * Injected errors, reopen, and an independent restart keep the previous state.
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
import { puzzleAttemptStore } from '../../puzzles/PuzzleAttemptStore.ts';
import { puzzleHistoryStorage } from '../../puzzles/PuzzleHistoryStorage.ts';
import { puzzleStreakStore } from '../../puzzles/PuzzleStreakStore.ts';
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
import { GuestKeyValueStorage, setGuestUpdateItemsFaultForTests } from '../guestKeyValueStorage.ts';
import { createAccountSpace } from '../accountSpace.ts';
import { accountDatabaseName } from '../ownerFiles.ts';
import { requireActiveOwnerSession } from '../ownerSessionContext.ts';
import { installOwnerPrivateStores } from '../ownerPrivateStores.ts';
import { removeSqlitePreviewTempRoot } from './sqlitePreviewTempRoot.ts';

function record(id: string, solved = true): PuzzleHistoryRecord {
  return {
    puzzleId: id,
    playedAt: '2026-12-23T00:00:00.000Z',
    solved,
    solvedWithoutHelp: solved,
    firstAttemptSuccess: solved,
    wrongChessMoves: solved ? 0 : 1,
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
  const root = await mkdtemp(join(tmpdir(), 'sqlitepreview-puzzle-attempt-'));
  const guestPath = join(root, SQLITE_PREVIEW_DB_NAME);
  const owner = 'acct-efefefefefef';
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

describe('SQLite preview puzzle attempts', { concurrency: false }, () => {
  it('replays a failed attempt without inversion, then survives reopen and restart', async () => {
    const files = await world();
    const original = GuestKeyValueStorage.prototype.updateItems;
    try {
      setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(files.guestPath));
      await admit(files.guestPath, 'guest', 'guest-space');

      GuestKeyValueStorage.prototype.updateItems = async () => {
        throw new Error('disk_full');
      };
      await assert.rejects(
        () => puzzleAttemptStore.commit({
          attemptId: 'A',
          recentId: 'A',
          history: record('A'),
          streak: { bandId: 'band', solved: true },
          expectedPreviousAttemptId: null,
        }),
        /disk_full/,
      );
      assert.deepEqual(await puzzleHistoryStorage.getHistory(), []);
      assert.equal((await puzzleStreakStore.getSnapshot()).currentByBand.band, undefined);

      GuestKeyValueStorage.prototype.updateItems = original;
      await puzzleAttemptStore.commit({
        attemptId: 'A',
        recentId: 'A',
        history: record('A'),
        streak: { bandId: 'band', solved: true },
        expectedPreviousAttemptId: null,
      });
      await puzzleAttemptStore.commit({
        attemptId: 'B',
        recentId: 'B',
        history: record('B'),
        streak: { bandId: 'band', solved: true },
        expectedPreviousAttemptId: 'A',
      });
      assert.deepEqual((await puzzleHistoryStorage.getHistory()).map((item) => item.puzzleId), ['B', 'A']);
      assert.equal((await puzzleStreakStore.getSnapshot()).currentByBand.band, 2);

      setGuestUpdateItemsFaultForTests((index) => {
        if (index === 1) throw new Error('disk_full');
      });
      await assert.rejects(
        () => puzzleAttemptStore.commit({
          attemptId: 'C',
          recentId: 'C',
          history: record('C'),
          streak: { bandId: 'band', solved: true },
          expectedPreviousAttemptId: 'B',
        }),
        /disk_full/,
      );
      setGuestUpdateItemsFaultForTests(null);
      await closeGuestDatabaseForTests();

      assert.equal(kv(files.guestPath, StorageKeys.puzzleHistory.key)?.includes('"C"'), false);
      assert.equal(JSON.parse(kv(files.guestPath, StorageKeys.puzzleStreaks.key) ?? '{}').currentByBand.band, 2);
      assert.equal(JSON.parse(kv(files.guestPath, StorageKeys.puzzleAttempts.key) ?? '{}').lastAttemptId, 'B');

      await admit(files.guestPath, 'guest', 'guest-space');
      assert.deepEqual((await puzzleHistoryStorage.getHistory()).map((item) => item.puzzleId), ['B', 'A']);
      assert.equal((await puzzleStreakStore.getSnapshot()).currentByBand.band, 2);
      const retried = await puzzleAttemptStore.commit({
        attemptId: 'C',
        recentId: 'C',
        history: record('C'),
        streak: { bandId: 'band', solved: true },
        expectedPreviousAttemptId: 'B',
      });
      assert.equal(retried.applied, true);
      const again = await puzzleAttemptStore.commit({
        attemptId: 'C',
        recentId: 'C',
        history: record('C'),
        streak: { bandId: 'band', solved: true },
        expectedPreviousAttemptId: 'B',
      });
      assert.equal(again.applied, false);
      assert.equal((await puzzleHistoryStorage.getHistory()).filter((item) => item.puzzleId === 'C').length, 1);
      assert.equal((await puzzleStreakStore.getSnapshot()).currentByBand.band, 3);
      assert.equal((await puzzleStreakStore.getSnapshot()).bestByBand.band, 3);

      await puzzleAttemptStore.commit({
        attemptId: 'help',
        recentId: 'help',
        history: record('help'),
        streak: null,
        expectedPreviousAttemptId: 'C',
      });
      assert.equal((await puzzleStreakStore.getSnapshot()).currentByBand.band, 3);
      await puzzleAttemptStore.commit({
        attemptId: 'miss',
        recentId: 'miss',
        history: record('miss', false),
        streak: { bandId: 'band', solved: false },
        expectedPreviousAttemptId: 'help',
      });
      assert.equal((await puzzleStreakStore.getSnapshot()).currentByBand.band, 0);
      assert.equal((await puzzleStreakStore.getSnapshot()).bestByBand.band, 3);

      await Promise.all(['d1', 'd2', 'd3'].map((id, index) => puzzleAttemptStore.commit({
        attemptId: id,
        recentId: id,
        history: record(id),
        streak: { bandId: 'band', solved: true },
        expectedPreviousAttemptId: index === 0 ? 'miss' : ['d1', 'd2'][index - 1],
      })));
      assert.equal((await puzzleStreakStore.getSnapshot()).currentByBand.band, 3);
      assert.equal((await puzzleStreakStore.getSnapshot()).bestByBand.band, 3);

      await closeGuestDatabaseForTests();
      await admit(files.accountPath, files.owner, 'account-space');
      assert.deepEqual(await puzzleHistoryStorage.getHistory(), []);
      assert.deepEqual(await puzzleStreakStore.getSnapshot(), { currentByBand: {}, bestByBand: {} });
      await puzzleAttemptStore.commit({
        attemptId: 'account-1',
        recentId: 'account-1',
        history: record('account-1'),
        streak: { bandId: 'band', solved: true },
        expectedPreviousAttemptId: null,
      });
      await closeGuestDatabaseForTests();
      assert.equal(JSON.parse(kv(files.guestPath, StorageKeys.puzzleStreaks.key) ?? '{}').currentByBand.band, 3);
      assert.equal(JSON.parse(kv(files.accountPath, StorageKeys.puzzleStreaks.key) ?? '{}').currentByBand.band, 1);
      assert.equal(kv(files.guestPath, StorageKeys.puzzleHistory.key)?.includes('account-1'), false);

      await admit(files.guestPath, 'guest', 'guest-space');
      const commitFromGuest = puzzleAttemptStore.commit;
      await closeGuestDatabaseForTests();
      admitGuestAccessForTests(null);
      await assert.rejects(
        async () => commitFromGuest({
          attemptId: 'late',
          recentId: 'late',
          history: record('late'),
          streak: { bandId: 'band', solved: true },
        }),
        /sqlitepreview_stale_session/,
      );
    } finally {
      setGuestUpdateItemsFaultForTests(null);
      GuestKeyValueStorage.prototype.updateItems = original;
      admitGuestAccessForTests(null);
      setGuestDatabaseOpenerForTests(null);
      await closeGuestDatabaseForTests();
      await removeSqlitePreviewTempRoot(files.root);
    }
  });
});
