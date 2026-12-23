/**
 * Concurrent puzzle history writes survive SQLite close and reopen.
 * Owner changes stay isolated. Fictional accounts and temporary files only.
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
    solved: id.endsWith('1'),
    solvedWithoutHelp: false,
    firstAttemptSuccess: false,
    wrongChessMoves: 1,
    recognitionFailures: 0,
    solutionRequested: false,
    themes: [],
    rating: 1100,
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
  const root = await mkdtemp(join(tmpdir(), 'sqlitepreview-puzzle-history-'));
  const guestPath = join(root, SQLITE_PREVIEW_DB_NAME);
  const owner = 'acct-cdcdcdcdcdcd';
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

describe('SQLite preview puzzle history', { concurrency: false }, () => {
  it('keeps concurrent puzzle results after close and reopen, and isolates the next owner', async () => {
    const files = await world();
    const original = GuestKeyValueStorage.prototype.updateItem;
    try {
      setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(files.guestPath));
      await admit(files.guestPath, 'guest', 'guest-space');
      const ids = ['g1', 'g2', 'g3', 'g4', 'g5', 'g6'];
      await Promise.all(ids.map((id) => puzzleHistoryStorage.pushRecentId(id)));
      await Promise.all(ids.map((id) => puzzleHistoryStorage.appendHistory(record(id))));
      await closeGuestDatabaseForTests();

      const recent = JSON.parse(kv(files.guestPath, StorageKeys.puzzleRecent.key) ?? '[]') as string[];
      const history = JSON.parse(kv(files.guestPath, StorageKeys.puzzleHistory.key) ?? '[]') as PuzzleHistoryRecord[];
      assert.deepEqual([...recent].sort(), [...ids].sort());
      assert.deepEqual(history.map((item) => item.puzzleId).sort(), [...ids].sort());

      await admit(files.guestPath, 'guest', 'guest-space');
      assert.deepEqual([...(await puzzleHistoryStorage.getRecentIds())].sort(), [...ids].sort());
      assert.deepEqual((await puzzleHistoryStorage.getHistory()).map((item) => item.puzzleId).sort(), [...ids].sort());

      GuestKeyValueStorage.prototype.updateItem = async () => {
        throw new Error('disk_full');
      };
      await assert.rejects(() => puzzleHistoryStorage.appendHistory(record('fail')), /disk_full/);
      GuestKeyValueStorage.prototype.updateItem = original;
      assert.equal((await puzzleHistoryStorage.getHistory()).some((item) => item.puzzleId === 'fail'), false);

      await closeGuestDatabaseForTests();
      await admit(files.accountPath, files.owner, 'account-space');
      assert.deepEqual(await puzzleHistoryStorage.getRecentIds(), []);
      assert.deepEqual(await puzzleHistoryStorage.getHistory(), []);
      await puzzleHistoryStorage.pushRecentId('account-1');
      await puzzleHistoryStorage.appendHistory(record('account-1'));
      await closeGuestDatabaseForTests();
      assert.equal(kv(files.accountPath, StorageKeys.puzzleRecent.key)?.includes('g1'), false);
      assert.match(kv(files.guestPath, StorageKeys.puzzleRecent.key) ?? '', /g1/);
      assert.doesNotMatch(kv(files.guestPath, StorageKeys.puzzleRecent.key) ?? '', /account-1/);

      await admit(files.guestPath, 'guest', 'guest-space');
      const pushFromGuest = puzzleHistoryStorage.pushRecentId;
      await closeGuestDatabaseForTests();
      admitGuestAccessForTests(null);
      await assert.rejects(async () => pushFromGuest('late'), /sqlitepreview_stale_session/);
      await admit(files.accountPath, files.owner, 'account-space');
      assert.deepEqual(await puzzleHistoryStorage.getRecentIds(), ['account-1']);
      assert.doesNotMatch(kv(files.guestPath, StorageKeys.puzzleRecent.key) ?? '', /late/);
    } finally {
      GuestKeyValueStorage.prototype.updateItem = original;
      admitGuestAccessForTests(null);
      setGuestDatabaseOpenerForTests(null);
      await closeGuestDatabaseForTests();
      await removeSqlitePreviewTempRoot(files.root);
    }
  });
});
