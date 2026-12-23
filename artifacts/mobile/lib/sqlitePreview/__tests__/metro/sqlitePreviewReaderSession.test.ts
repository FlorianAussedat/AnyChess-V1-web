/**
 * Metro path: the historical reader session stays on the owner that scheduled it.
 */
import assert from 'node:assert/strict';
import { mkdtemp, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { NodeOpeningsSqlDatabase } from '../../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { bindOpeningsSqliteDatabase } from '../../../openingsSqlite/openingsDbSingleton.ts';
import { parseReaderPgn } from '../../../gameReader/parseReaderPgn.ts';
import { createGameReaderState } from '../../../gameReader/gameReaderState.ts';
import {
  captureSharedGameSessionStore,
  flushSharedGameSessionOnUnmount,
  loadSharedGameSession,
  peekSharedGameSession,
  saveSharedGameSession,
  scheduleSaveSharedGameSession,
} from '../../../gameReader/sharedReaderPosition.ts';
import { StorageKeys } from '../../../storage/StorageKeys.ts';
import { SQLITE_PREVIEW_DB_NAME } from '../../constants.ts';
import { writeSyntheticGuestBusiness } from '../../guestBusiness.ts';
import { openOrCreateGuestSpace } from '../../guestSpace.ts';
import { createNodeSqlitePreviewFs } from '../../nodeFs.ts';
import {
  acquireGuestDatabase,
  admitGuestAccessForTests,
  bindSqlitePreviewDatabaseOpener,
  closeGuestDatabaseForTests,
  setGuestDatabaseOpenerForTests,
} from '../../guestAccess.ts';
import { createAccountSpace } from '../../accountSpace.ts';
import { accountDatabaseName } from '../../ownerFiles.ts';
import { requireActiveOwnerSession } from '../../ownerSessionContext.ts';
import {
  bindGuestAsyncStorageSession,
  clearGuestAsyncStorageSession,
} from '../../guestAsyncStorage.ts';
import { installOwnerPrivateStores } from '../../ownerPrivateStores.ts';
import { removeSqlitePreviewTempRoot } from '../sqlitePreviewTempRoot.ts';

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

function kv(path: string, key: string): string | null {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const row = db.prepare('SELECT value FROM kv_docs WHERE key = ?').get(key) as { value: string } | undefined;
    return row?.value ?? null;
  } finally {
    db.close();
  }
}

describe('Metro SQLite preview reader session', { concurrency: false }, () => {
  it('does not restore a guest reader session after the account is admitted', async () => {
    const root = await mkdtemp(join(tmpdir(), 'sqlitepreview-metro-reader-'));
    const guestPath = join(root, SQLITE_PREVIEW_DB_NAME);
    const owner = 'acct-efefefefefef';
    const accountPath = join(root, accountDatabaseName(owner));
    try {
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

      const parsed = parseReaderPgn('1. d4 d5 *');
      assert.equal(parsed.ok, true);
      if (!parsed.ok) return;
      const state = createGameReaderState({ ...parsed.game, id: 'metro-game' }, 0);

      setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(guestPath));
      admitGuestAccessForTests(space('guest', 'guest-space'));
      bindOpeningsSqliteDatabase(await acquireGuestDatabase());
      bindGuestAsyncStorageSession(requireActiveOwnerSession());
      installOwnerPrivateStores(requireActiveOwnerSession());
      await saveSharedGameSession({
        gameId: 'metro-game',
        game: state.game,
        currentNodeId: state.currentNodeId,
        activeLineNodeIds: state.activeLineNodeIds,
        boardFlipped: true,
        explorationOriginNodeId: null,
      });

      await closeGuestDatabaseForTests();
      bindSqlitePreviewDatabaseOpener(async () => NodeOpeningsSqlDatabase.open(accountPath));
      admitGuestAccessForTests(space(owner, 'account-space'));
      bindOpeningsSqliteDatabase(await acquireGuestDatabase());
      bindGuestAsyncStorageSession(requireActiveOwnerSession());
      installOwnerPrivateStores(requireActiveOwnerSession());

      assert.equal(await loadSharedGameSession('metro-game'), null);
      assert.match(kv(guestPath, StorageKeys.gameSession.key) ?? '', /metro-game/);
      assert.equal(kv(accountPath, StorageKeys.gameSession.key), null);

      await saveSharedGameSession({
        gameId: 'metro-game',
        game: state.game,
        currentNodeId: state.currentNodeId,
        activeLineNodeIds: state.activeLineNodeIds,
        boardFlipped: false,
        explorationOriginNodeId: null,
      });
      assert.equal((await loadSharedGameSession('metro-game'))?.boardFlipped, false);
      assert.match(kv(guestPath, StorageKeys.gameSession.key) ?? '', /"boardFlipped":true/);
      assert.match(kv(accountPath, StorageKeys.gameSession.key) ?? '', /"boardFlipped":false/);

      await closeGuestDatabaseForTests();
      bindSqlitePreviewDatabaseOpener(async () => NodeOpeningsSqlDatabase.open(guestPath));
      admitGuestAccessForTests(space('guest', 'guest-space'));
      bindOpeningsSqliteDatabase(await acquireGuestDatabase());
      bindGuestAsyncStorageSession(requireActiveOwnerSession());
      installOwnerPrivateStores(requireActiveOwnerSession());
      assert.equal((await loadSharedGameSession('metro-game'))?.boardFlipped, true);
      assert.equal(await loadSharedGameSession('metro-other'), null);

      const guestStore = captureSharedGameSessionStore();
      admitGuestAccessForTests(null);
      flushSharedGameSessionOnUnmount(guestStore);
      await new Promise((resolve) => setTimeout(resolve, 20));

      bindSqlitePreviewDatabaseOpener(async () => NodeOpeningsSqlDatabase.open(accountPath));
      admitGuestAccessForTests(space(owner, 'account-space'));
      bindOpeningsSqliteDatabase(await acquireGuestDatabase());
      bindGuestAsyncStorageSession(requireActiveOwnerSession());
      installOwnerPrivateStores(requireActiveOwnerSession());
      scheduleSaveSharedGameSession({
        gameId: 'metro-pending-b',
        game: { ...state.game, id: 'metro-pending-b' },
        currentNodeId: state.currentNodeId,
        activeLineNodeIds: state.activeLineNodeIds,
        boardFlipped: false,
        explorationOriginNodeId: null,
      });
      flushSharedGameSessionOnUnmount(guestStore);
      await new Promise((resolve) => setTimeout(resolve, 20));
      assert.equal(peekSharedGameSession('metro-pending-b')?.gameId, 'metro-pending-b');
      assert.doesNotMatch(kv(accountPath, StorageKeys.gameSession.key) ?? '', /metro-pending-b/);
    } finally {
      admitGuestAccessForTests(null);
      setGuestDatabaseOpenerForTests(null);
      await closeGuestDatabaseForTests();
      clearGuestAsyncStorageSession();
      await removeSqlitePreviewTempRoot(root);
    }
  });
});
