/**
 * Replay of reader persistence cases on a real temporary SQLite file.
 * Verification reads the file again after the database is closed and reopened.
 */
import assert from 'node:assert/strict';
import { mkdtemp, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { NodeOpeningsSqlDatabase } from '../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { bindOpeningsSqliteDatabase } from '../../openingsSqlite/openingsDbSingleton.ts';
import { parseReaderPgn } from '../../gameReader/parseReaderPgn.ts';
import { createGameReaderState } from '../../gameReader/gameReaderState.ts';
import {
  clearSharedGameSession,
  flushSharedGameSession,
  loadSharedGameSession,
  peekSharedGameSession,
  saveSharedGameSession,
  scheduleSaveSharedGameSession,
} from '../../gameReader/sharedReaderPosition.ts';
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
import { requireActiveOwnerSession } from '../ownerSessionContext.ts';
import { installOwnerPrivateStores } from '../ownerPrivateStores.ts';
import { removeSqlitePreviewTempRoot } from './sqlitePreviewTempRoot.ts';

const PGN = `[White "A"]
[Black "B"]
[Result "*"]

1. e4 e5 *`;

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

function readerInput(gameId: string, boardFlipped = false) {
  const parsed = parseReaderPgn(PGN);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) throw new Error('pgn');
  const game = { ...parsed.game, id: gameId };
  const state = createGameReaderState(game, 0);
  return {
    gameId,
    game: state.game,
    currentNodeId: state.currentNodeId,
    activeLineNodeIds: state.activeLineNodeIds,
    boardFlipped,
    explorationOriginNodeId: null,
  };
}

async function world() {
  const root = await mkdtemp(join(tmpdir(), 'sqlitepreview-reader-model-'));
  const guestPath = join(root, SQLITE_PREVIEW_DB_NAME);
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
  return { root, guestPath };
}

async function admit(path: string) {
  bindSqlitePreviewDatabaseOpener(async () => NodeOpeningsSqlDatabase.open(path));
  admitGuestAccessForTests({
    status: 'reopened',
    spaceId: 'guest-space',
    owner: 'guest',
    origin: 'native_blank_v1',
    generation: '1',
    reason: null,
    empty: false,
  });
  bindOpeningsSqliteDatabase(await acquireGuestDatabase());
  installOwnerPrivateStores(requireActiveOwnerSession());
}

describe('SQLite preview reader model replay', { concurrency: false }, () => {
  it('reopens confirmed saves, deferred saves, clears, and recovered failures', async () => {
    const files = await world();
    const originalSet = GuestKeyValueStorage.prototype.setItem;
    try {
      setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(files.guestPath));
      await admit(files.guestPath);

      await saveSharedGameSession(readerInput('saved', true));
      await closeGuestDatabaseForTests();
      await admit(files.guestPath);
      assert.equal((await loadSharedGameSession('saved'))?.boardFlipped, true);
      assert.match(kv(files.guestPath, StorageKeys.gameSession.key) ?? '', /"gameId":"saved"/);

      scheduleSaveSharedGameSession(readerInput('deferred', true));
      assert.equal(await loadSharedGameSession('other'), null);
      assert.equal((await loadSharedGameSession('deferred'))?.gameId, 'deferred');
      await flushSharedGameSession();
      await closeGuestDatabaseForTests();
      await admit(files.guestPath);
      assert.equal((await loadSharedGameSession('deferred'))?.boardFlipped, true);

      let failWrites = true;
      GuestKeyValueStorage.prototype.setItem = async function setItem(key, value) {
        if (failWrites && key === StorageKeys.gameSession.key) throw new Error('disk_full');
        return originalSet.call(this, key, value);
      };
      await assert.rejects(() => saveSharedGameSession(readerInput('recovered', true)), /disk_full/);
      assert.equal(peekSharedGameSession()?.gameId, 'recovered');
      failWrites = false;
      GuestKeyValueStorage.prototype.setItem = originalSet;
      await flushSharedGameSession();
      await closeGuestDatabaseForTests();
      await admit(files.guestPath);
      assert.equal((await loadSharedGameSession('recovered'))?.boardFlipped, true);
      assert.match(kv(files.guestPath, StorageKeys.gameSession.key) ?? '', /"gameId":"recovered"/);

      await clearSharedGameSession();
      await closeGuestDatabaseForTests();
      await admit(files.guestPath);
      assert.equal(await loadSharedGameSession('recovered'), null);
      assert.equal(kv(files.guestPath, StorageKeys.gameSession.key), null);
    } finally {
      GuestKeyValueStorage.prototype.setItem = originalSet;
      admitGuestAccessForTests(null);
      setGuestDatabaseOpenerForTests(null);
      await closeGuestDatabaseForTests();
      await removeSqlitePreviewTempRoot(files.root);
    }
  });
});
