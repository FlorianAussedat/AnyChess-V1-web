/**
 * Reader sessions, puzzle history, folder expansion, and screen records
 * stay with the owner that created them. Fictional accounts only.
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
  captureSharedGameSessionStore,
  flushSharedGameSession,
  flushSharedGameSessionOnUnmount,
  loadSharedGameSession,
  peekSharedGameSession,
  saveSharedGameSession,
  scheduleSaveSharedGameSession,
  clearSharedGameSession,
} from '../../gameReader/sharedReaderPosition.ts';
import { puzzleHistoryStorage } from '../../puzzles/PuzzleHistoryStorage.ts';
import { loadExpandedFolderIds, saveExpandedFolderIds } from '../../repertoire/folderTreeExpanded.ts';
import { MoveNamingRecordsStore } from '../../moveNaming/MoveNamingRecords.ts';
import { defaultKeyValueStorage } from '../../storage/AsyncKeyValueStorage.ts';
import { StorageKeys } from '../../storage/StorageKeys.ts';
import { SQLITE_PREVIEW_DB_NAME } from '../constants.ts';
import { writeSyntheticGuestBusiness } from '../guestBusiness.ts';
import { openOrCreateGuestSpace } from '../guestSpace.ts';
import { createNodeSqlitePreviewFs } from '../nodeFs.ts';
import {
  acquireGuestDatabase,
  admitGuestAccessForTests,
  beginGuestDatabaseRestore,
  beginSqlitePreviewOwnerTransition,
  bindSqlitePreviewDatabaseOpener,
  closeGuestDatabaseForTests,
  endGuestDatabaseRestore,
  endSqlitePreviewOwnerTransition,
  guestOwnerCloseAdmissionClosed,
  guestRestoreInProgress,
  setGuestDatabaseOpenerForTests,
  withGuestDatabase,
  writeGuestDocument,
} from '../guestAccess.ts';
import {
  captureActivitySessionsStorage,
  loadActivitySessions,
  registerActivitySessionFlush,
  upsertActivitySession,
} from '../../activitySessions/ActivitySessionsStore.ts';
import { GuestKeyValueStorage } from '../guestKeyValueStorage.ts';
import { appendScoreEvent } from '../../openingScore/store.ts';
import { openingScoreJournalCountForTests } from '../../openingScore/store.ts';
import { createAccountSpace } from '../accountSpace.ts';
import { accountDatabaseName } from '../ownerFiles.ts';
import { requireActiveOwnerSession } from '../ownerSessionContext.ts';
import { installOwnerPrivateStores } from '../ownerPrivateStores.ts';
import { activeScoreOwner } from '../../openingScore/store.ts';
import { removeSqlitePreviewTempRoot } from './sqlitePreviewTempRoot.ts';

const PGN = `[White "A"]
[Black "B"]
[Result "*"]

1. e4 e5 *`;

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

async function world() {
  const root = await mkdtemp(join(tmpdir(), 'sqlitepreview-reader-'));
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

function readerInput(gameId: string) {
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
    boardFlipped: false,
    explorationOriginNodeId: null,
  };
}

describe('SQLite preview reader and remaining private consumers', { concurrency: false }, () => {
  it('keeps reader sessions, puzzle history, folder expansion, and records per owner', async () => {
    const files = await world();
    const screenRecords = new MoveNamingRecordsStore(defaultKeyValueStorage);
    try {
      setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(files.guestPath));
      await admit(files.guestPath, 'guest', 'guest-space');
      assert.equal(activeScoreOwner(), 'guest');

      await saveSharedGameSession({ ...readerInput('game-shared'), boardFlipped: true });
      await saveSharedGameSession(readerInput('game-guest-only'));
      await puzzleHistoryStorage.pushRecentId('puzzle-guest');
      await saveExpandedFolderIds(['folder-guest']);
      await screenRecords.saveScore(7);

      scheduleSaveSharedGameSession({
        ...readerInput('game-shared'),
        boardFlipped: true,
      });

      admitGuestAccessForTests(null);
      await closeGuestDatabaseForTests();
      await new Promise((resolve) => setTimeout(resolve, 400));
      assert.doesNotMatch(kv(files.guestPath, StorageKeys.gameSession.key) ?? '', /"boardFlipped":true/);
      await assert.rejects(async () => flushSharedGameSession(), /sqlitepreview_stale_session/);

      await admit(files.accountPath, files.owner, 'account-space');
      assert.equal(activeScoreOwner(), files.owner);

      assert.equal(await loadSharedGameSession('game-shared'), null);
      assert.equal(await loadSharedGameSession('game-guest-only'), null);
      assert.deepEqual(await puzzleHistoryStorage.getRecentIds(), []);
      assert.deepEqual(await loadExpandedFolderIds(), []);
      assert.equal(await screenRecords.loadBest(), 0);

      await saveSharedGameSession({ ...readerInput('game-shared'), boardFlipped: false });
      await saveSharedGameSession(readerInput('game-account-only'));
      await puzzleHistoryStorage.pushRecentId('puzzle-account');
      await saveExpandedFolderIds(['folder-account']);
      await screenRecords.saveScore(3);
      await flushSharedGameSession();

      assert.match(kv(files.guestPath, StorageKeys.gameSession.key) ?? '', /game-guest-only/);
      assert.doesNotMatch(kv(files.guestPath, StorageKeys.gameSession.key) ?? '', /game-account-only/);
      assert.doesNotMatch(kv(files.accountPath, StorageKeys.gameSession.key) ?? '', /game-guest-only/);
      assert.match(kv(files.accountPath, StorageKeys.gameSession.key) ?? '', /game-account-only/);
      assert.match(kv(files.guestPath, StorageKeys.puzzleRecent.key) ?? '', /puzzle-guest/);
      assert.doesNotMatch(kv(files.accountPath, StorageKeys.puzzleRecent.key) ?? '', /puzzle-guest/);
      assert.match(kv(files.guestPath, StorageKeys.openingsTreeExpanded.key) ?? '', /folder-guest/);
      assert.doesNotMatch(kv(files.accountPath, StorageKeys.openingsTreeExpanded.key) ?? '', /folder-guest/);

      await closeGuestDatabaseForTests();
      await admit(files.guestPath, 'guest', 'guest-space');
      const restoredDifferent = await loadSharedGameSession('game-guest-only');
      assert.equal(restoredDifferent?.gameId, 'game-guest-only');
      assert.equal(await loadSharedGameSession('game-shared'), null);
      await saveSharedGameSession({ ...readerInput('game-shared'), boardFlipped: true });
      const restoredSame = await loadSharedGameSession('game-shared');
      assert.equal(restoredSame?.gameId, 'game-shared');
      assert.equal(restoredSame?.boardFlipped, true);
      assert.deepEqual(await puzzleHistoryStorage.getRecentIds(), ['puzzle-guest']);
      assert.deepEqual(await loadExpandedFolderIds(), ['folder-guest']);
      assert.equal(await screenRecords.loadBest(), 7);

      await closeGuestDatabaseForTests();
      await admit(files.accountPath, files.owner, 'account-space');
      await saveSharedGameSession({ ...readerInput('game-shared'), boardFlipped: false });
      const accountSame = await loadSharedGameSession('game-shared');
      assert.equal(accountSame?.boardFlipped, false);
      assert.equal(await loadSharedGameSession('game-guest-only'), null);
      assert.match(kv(files.guestPath, StorageKeys.gameSession.key) ?? '', /"boardFlipped":true/);
      assert.match(kv(files.accountPath, StorageKeys.gameSession.key) ?? '', /"boardFlipped":false/);

      await closeGuestDatabaseForTests();
      admitGuestAccessForTests(null);
      await assert.rejects(async () => loadSharedGameSession('game-shared'), /sqlitepreview_stale_session/);
      await assert.rejects(async () => puzzleHistoryStorage.getRecentIds(), /sqlitepreview_stale_session/);
      await assert.rejects(async () => loadExpandedFolderIds(), /sqlitepreview_stale_session/);
      await assert.rejects(async () => screenRecords.loadBest(), /sqlitepreview_stale_session/);
      assert.throws(() => activeScoreOwner(), /sqlitepreview_stale_session/);
    } finally {
      admitGuestAccessForTests(null);
      setGuestDatabaseOpenerForTests(null);
      await closeGuestDatabaseForTests();
      await removeSqlitePreviewTempRoot(files.root);
    }
  });

  it('unmounts the captured reader store without flushing the next owner', async () => {
    const files = await world();
    const rejected: unknown[] = [];
    const onReject = (reason: unknown) => {
      rejected.push(reason);
    };
    process.on('unhandledRejection', onReject);
    try {
      setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(files.guestPath));
      await admit(files.guestPath, 'guest', 'guest-space');
      const guestStore = captureSharedGameSessionStore();
      scheduleSaveSharedGameSession(readerInput('game-unmount-a'));
      admitGuestAccessForTests(null);
      await closeGuestDatabaseForTests();
      flushSharedGameSessionOnUnmount(guestStore);
      await new Promise((resolve) => setTimeout(resolve, 20));
      assert.deepEqual(rejected, []);

      await admit(files.accountPath, files.owner, 'account-space');
      const accountStore = captureSharedGameSessionStore();
      scheduleSaveSharedGameSession({
        ...readerInput('game-unmount-b'),
        boardFlipped: true,
      });
      flushSharedGameSessionOnUnmount(guestStore);
      await new Promise((resolve) => setTimeout(resolve, 20));
      assert.deepEqual(rejected, []);
      assert.equal(peekSharedGameSession('game-unmount-b')?.boardFlipped, true);
      assert.equal(kv(files.accountPath, StorageKeys.gameSession.key), null);

      await new Promise((resolve) => setTimeout(resolve, 400));
      assert.match(kv(files.accountPath, StorageKeys.gameSession.key) ?? '', /game-unmount-b/);
      await accountStore.flushSharedGameSession();
    } finally {
      process.off('unhandledRejection', onReject);
      admitGuestAccessForTests(null);
      setGuestDatabaseOpenerForTests(null);
      await closeGuestDatabaseForTests();
      await removeSqlitePreviewTempRoot(files.root);
    }
  });

  it('keeps a captured activity write on the opening owner after the next owner is admitted', async () => {
    const files = await world();
    try {
      setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(files.guestPath));
      await admit(files.guestPath, 'guest', 'guest-space');
      const guestStorage = captureActivitySessionsStorage();
      await upsertActivitySession({
        id: 'activity-guest',
        kind: 'classic',
        modeId: 'classic',
        noun: 'partie',
        title: 'Partie invitée',
        summary: '1. e4',
        route: '/classic',
        updatedAt: 1,
        inProgress: true,
        payload: { owner: 'guest' },
      }, guestStorage);
      assert.match(kv(files.guestPath, StorageKeys.activitySessions.key) ?? '', /activity-guest/);

      admitGuestAccessForTests(null);
      await closeGuestDatabaseForTests();
      await admit(files.accountPath, files.owner, 'account-space');
      await upsertActivitySession({
        id: 'activity-account',
        kind: 'classic',
        modeId: 'classic',
        noun: 'partie',
        title: 'Partie compte',
        summary: '1. d4',
        route: '/classic',
        updatedAt: 2,
        inProgress: true,
        payload: { owner: 'account' },
      });
      await assert.rejects(
        () => upsertActivitySession({
          id: 'activity-late-guest',
          kind: 'classic',
          modeId: 'classic',
          noun: 'partie',
          title: 'Partie tardive',
          summary: '1. c4',
          route: '/classic',
          updatedAt: 3,
          inProgress: true,
          payload: { owner: 'guest' },
        }, guestStorage),
        /sqlitepreview_stale_session/,
      );
      assert.doesNotMatch(kv(files.accountPath, StorageKeys.activitySessions.key) ?? '', /activity-guest|activity-late-guest/);
      assert.match(kv(files.accountPath, StorageKeys.activitySessions.key) ?? '', /activity-account/);
      assert.match(kv(files.guestPath, StorageKeys.activitySessions.key) ?? '', /activity-guest/);
      assert.equal((await loadActivitySessions()).sessions['activity-account']?.title, 'Partie compte');
    } finally {
      admitGuestAccessForTests(null);
      setGuestDatabaseOpenerForTests(null);
      await closeGuestDatabaseForTests();
      await removeSqlitePreviewTempRoot(files.root);
    }
  });

  it('flushes the pending reader save before the owner session closes', async () => {
    const files = await world();
    try {
      setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(files.guestPath));
      await admit(files.guestPath, 'guest', 'guest-space');
      scheduleSaveSharedGameSession({
        ...readerInput('game-close-flush'),
        boardFlipped: true,
      });
      assert.equal(kv(files.guestPath, StorageKeys.gameSession.key), null);
      await beginSqlitePreviewOwnerTransition();
      assert.match(kv(files.guestPath, StorageKeys.gameSession.key) ?? '', /game-close-flush/);
      assert.match(kv(files.guestPath, StorageKeys.gameSession.key) ?? '', /"boardFlipped":true/);
      endSqlitePreviewOwnerTransition();
      await new Promise((resolve) => setTimeout(resolve, 20));
      assert.equal(openingScoreJournalCountForTests(), 0);
    } finally {
      admitGuestAccessForTests(null);
      setGuestDatabaseOpenerForTests(null);
      await closeGuestDatabaseForTests();
      endSqlitePreviewOwnerTransition();
      await removeSqlitePreviewTempRoot(files.root);
    }
  });

  it('finishes a write already admitted before owner change or restore closes the session', async () => {
    const files = await world();
    try {
      setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(files.guestPath));
      await admit(files.guestPath, 'guest', 'guest-space');

      const conserve = async (key: string, close: () => Promise<void>) => {
        let release!: () => void;
        const gate = new Promise<void>((resolve) => {
          release = resolve;
        });
        const blocker = withGuestDatabase(async () => {
          await gate;
        });
        const writer = writeGuestDocument(key, 'saved-before-close');
        const closing = close();
        for (let attempt = 0; attempt < 50 && !guestRestoreInProgress(); attempt += 1) {
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        assert.equal(guestRestoreInProgress(), true);
        await assert.rejects(() => writeGuestDocument(`${key}-late`, 'no'), /sqlitepreview_restore_in_progress|sqlitepreview_stale_session/);
        release();
        await blocker;
        await writer;
        await closing;
        assert.equal(kv(files.guestPath, key), 'saved-before-close');
        assert.equal(kv(files.guestPath, `${key}-late`), null);
      };

      await conserve('drain-transition', () => beginSqlitePreviewOwnerTransition());
      endSqlitePreviewOwnerTransition();
      await admit(files.guestPath, 'guest', 'guest-space');
      await conserve('drain-restore', () => beginGuestDatabaseRestore());
      endGuestDatabaseRestore();

      await admit(files.accountPath, files.owner, 'account-space');
      assert.equal(kv(files.accountPath, 'drain-transition'), null);
      assert.equal(kv(files.accountPath, 'drain-restore'), null);
      assert.equal(kv(files.guestPath, 'drain-transition'), 'saved-before-close');
      assert.equal(kv(files.guestPath, 'drain-restore'), 'saved-before-close');
    } finally {
      admitGuestAccessForTests(null);
      setGuestDatabaseOpenerForTests(null);
      endSqlitePreviewOwnerTransition();
      endGuestDatabaseRestore();
      await closeGuestDatabaseForTests();
      await removeSqlitePreviewTempRoot(files.root);
    }
  });

  it('refuses a reader save scheduled during the last close flush and keeps the saved position', async () => {
    const files = await world();
    try {
      setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(files.guestPath));
      await admit(files.guestPath, 'guest', 'guest-space');
      await saveSharedGameSession(readerInput('initial'));

      const closeWithLateSave = async (close: () => Promise<void>) => {
        let release!: () => void;
        let entered!: () => void;
        const gate = new Promise<void>((resolve) => {
          release = resolve;
        });
        const started = new Promise<void>((resolve) => {
          entered = resolve;
        });
        const unregister = registerActivitySessionFlush(async () => {
          entered();
          await gate;
          assert.equal(guestOwnerCloseAdmissionClosed(), true);
          assert.throws(
            () => scheduleSaveSharedGameSession(readerInput('late')),
            /sqlitepreview_restore_in_progress/,
          );
          await assert.rejects(
            async () => appendScoreEvent({} as never, 'guest'),
            /sqlitepreview_restore_in_progress/,
          );
          await writeGuestDocument('close-flush-write', 'kept');
        });
        const closing = close();
        try {
          await started;
          assert.equal(guestRestoreInProgress(), false);
          release();
          await closing;
        } finally {
          unregister();
        }
      };

      await closeWithLateSave(() => beginGuestDatabaseRestore());
      endGuestDatabaseRestore();
      await admit(files.guestPath, 'guest', 'guest-space');
      assert.equal((await loadSharedGameSession('initial'))?.gameId, 'initial');
      assert.equal(await loadSharedGameSession('late'), null);
      assert.equal(kv(files.guestPath, 'close-flush-write'), 'kept');
      assert.doesNotMatch(kv(files.guestPath, StorageKeys.gameSession.key) ?? '', /"gameId":"late"/);

      await saveSharedGameSession(readerInput('initial'));
      await closeWithLateSave(() => beginSqlitePreviewOwnerTransition());
      endSqlitePreviewOwnerTransition();
      await admit(files.guestPath, 'guest', 'guest-space');
      assert.equal((await loadSharedGameSession('initial'))?.gameId, 'initial');
      assert.equal(await loadSharedGameSession('late'), null);
      assert.doesNotMatch(kv(files.guestPath, StorageKeys.gameSession.key) ?? '', /"gameId":"late"/);
    } finally {
      admitGuestAccessForTests(null);
      setGuestDatabaseOpenerForTests(null);
      endSqlitePreviewOwnerTransition();
      endGuestDatabaseRestore();
      await closeGuestDatabaseForTests();
      await removeSqlitePreviewTempRoot(files.root);
    }
  });

  it('aborts close when reader persistence fails and keeps the position for a later flush', async () => {
    const files = await world();
    const original = GuestKeyValueStorage.prototype.setItem;
    try {
      setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(files.guestPath));
      await admit(files.guestPath, 'guest', 'guest-space');
      scheduleSaveSharedGameSession({
        ...readerInput('unsaved-close'),
        boardFlipped: true,
      });
      GuestKeyValueStorage.prototype.setItem = async () => {
        throw new Error('disk_full');
      };
      await assert.rejects(() => beginGuestDatabaseRestore(), /disk_full/);
      assert.equal(guestRestoreInProgress(), false);
      assert.equal(guestOwnerCloseAdmissionClosed(), false);
      assert.equal(kv(files.guestPath, StorageKeys.gameSession.key), null);
      GuestKeyValueStorage.prototype.setItem = original;
      const saved = await flushSharedGameSession();
      assert.equal(saved?.gameId, 'unsaved-close');
      assert.match(kv(files.guestPath, StorageKeys.gameSession.key) ?? '', /unsaved-close/);
      await beginGuestDatabaseRestore();
      endGuestDatabaseRestore();
      await admit(files.guestPath, 'guest', 'guest-space');
      assert.equal((await loadSharedGameSession('unsaved-close'))?.boardFlipped, true);
    } finally {
      GuestKeyValueStorage.prototype.setItem = original;
      admitGuestAccessForTests(null);
      setGuestDatabaseOpenerForTests(null);
      endGuestDatabaseRestore();
      await closeGuestDatabaseForTests();
      await removeSqlitePreviewTempRoot(files.root);
    }
  });

  it('does not replay a failed reader save after a newer save during close', async () => {
    const files = await world();
    const original = GuestKeyValueStorage.prototype.setItem;
    try {
      setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(files.guestPath));

      const replay = async (close: () => Promise<void>, reopen: () => Promise<void>) => {
        await admit(files.guestPath, 'guest', 'guest-space');
        let failNext = true;
        let release!: () => void;
        let entered!: () => void;
        const gate = new Promise<void>((resolve) => {
          release = resolve;
        });
        const started = new Promise<void>((resolve) => {
          entered = resolve;
        });
        let hold = false;
        GuestKeyValueStorage.prototype.setItem = async function setItem(key, value) {
          if (failNext && key === StorageKeys.gameSession.key) {
            failNext = false;
            throw new Error('disk_full');
          }
          if (hold && key === StorageKeys.gameSession.key) {
            entered();
            await gate;
          }
          return original.call(this, key, value);
        };
        scheduleSaveSharedGameSession({
          ...readerInput('same'),
          boardFlipped: false,
        });
        await assert.rejects(() => close(), /disk_full/);
        assert.equal(guestOwnerCloseAdmissionClosed(), false);
        hold = true;
        const saving = saveSharedGameSession({
          ...readerInput('same'),
          boardFlipped: true,
        });
        await started;
        const closing = close();
        release();
        const saved = await saving;
        await closing;
        assert.equal(saved.boardFlipped, true);
        GuestKeyValueStorage.prototype.setItem = original;
        await reopen();
        await admit(files.guestPath, 'guest', 'guest-space');
        const restored = await loadSharedGameSession('same');
        assert.equal(restored?.boardFlipped, true);
        assert.match(kv(files.guestPath, StorageKeys.gameSession.key) ?? '', /"boardFlipped":true/);

        await closeGuestDatabaseForTests();
        await admit(files.guestPath, 'guest', 'guest-space');
        let failNewer = true;
        GuestKeyValueStorage.prototype.setItem = async function setItem(key, value) {
          if (failNewer && key === StorageKeys.gameSession.key && value.includes('"boardFlipped":true')) {
            throw new Error('disk_full');
          }
          return original.call(this, key, value);
        };
        await saveSharedGameSession({
          ...readerInput('same'),
          boardFlipped: false,
        });
        await assert.rejects(
          () => saveSharedGameSession({
            ...readerInput('same'),
            boardFlipped: true,
          }),
          /disk_full/,
        );
        await assert.rejects(() => close(), /disk_full/);
        assert.equal(guestOwnerCloseAdmissionClosed(), false);
        failNewer = false;
        GuestKeyValueStorage.prototype.setItem = original;
        const recovered = await flushSharedGameSession();
        assert.equal(recovered?.boardFlipped, true);
        await close();
        await reopen();
        await admit(files.guestPath, 'guest', 'guest-space');
        assert.equal((await loadSharedGameSession('same'))?.boardFlipped, true);
        assert.match(kv(files.guestPath, StorageKeys.gameSession.key) ?? '', /"boardFlipped":true/);
      };

      await replay(
        () => beginGuestDatabaseRestore(),
        async () => {
          endGuestDatabaseRestore();
        },
      );
      await replay(
        () => beginSqlitePreviewOwnerTransition(),
        async () => {
          endSqlitePreviewOwnerTransition();
        },
      );
    } finally {
      GuestKeyValueStorage.prototype.setItem = original;
      admitGuestAccessForTests(null);
      setGuestDatabaseOpenerForTests(null);
      endSqlitePreviewOwnerTransition();
      endGuestDatabaseRestore();
      await closeGuestDatabaseForTests();
      await removeSqlitePreviewTempRoot(files.root);
    }
  });

  it('clears the reader session after an in-flight save and retries a failed clear', async () => {
    const files = await world();
    const originalSet = GuestKeyValueStorage.prototype.setItem;
    const originalRemove = GuestKeyValueStorage.prototype.removeItem;
    try {
      setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(files.guestPath));
      await admit(files.guestPath, 'guest', 'guest-space');
      let release!: () => void;
      let entered!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const started = new Promise<void>((resolve) => {
        entered = resolve;
      });
      let hold = true;
      GuestKeyValueStorage.prototype.setItem = async function setItem(key, value) {
        if (hold && key === StorageKeys.gameSession.key) {
          entered();
          await gate;
        }
        return originalSet.call(this, key, value);
      };
      const saving = saveSharedGameSession(readerInput('cleared'));
      await started;
      const clearing = clearSharedGameSession();
      release();
      await saving;
      await clearing;
      await flushSharedGameSession();
      assert.equal(kv(files.guestPath, StorageKeys.gameSession.key), null);
      assert.equal(peekSharedGameSession(), null);

      hold = false;
      await saveSharedGameSession({
        ...readerInput('cleared'),
        boardFlipped: true,
      });
      let failRemove = true;
      GuestKeyValueStorage.prototype.removeItem = async function removeItem(key) {
        if (failRemove && key === StorageKeys.gameSession.key) throw new Error('clear_failed');
        return originalRemove.call(this, key);
      };
      await assert.rejects(() => clearSharedGameSession(), /clear_failed/);
      assert.match(kv(files.guestPath, StorageKeys.gameSession.key) ?? '', /"boardFlipped":true/);
      failRemove = false;
      await flushSharedGameSession();
      assert.equal(kv(files.guestPath, StorageKeys.gameSession.key), null);
      await beginGuestDatabaseRestore();
      endGuestDatabaseRestore();
      await admit(files.guestPath, 'guest', 'guest-space');
      assert.equal(await loadSharedGameSession('cleared'), null);
    } finally {
      GuestKeyValueStorage.prototype.setItem = originalSet;
      GuestKeyValueStorage.prototype.removeItem = originalRemove;
      admitGuestAccessForTests(null);
      setGuestDatabaseOpenerForTests(null);
      endGuestDatabaseRestore();
      await closeGuestDatabaseForTests();
      await removeSqlitePreviewTempRoot(files.root);
    }
  });

  it('confirms immediate reader mutations only after SQLite writes and keeps cache aligned on close', async () => {
    const files = await world();
    const originalSet = GuestKeyValueStorage.prototype.setItem;
    const originalRemove = GuestKeyValueStorage.prototype.removeItem;
    try {
      setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(files.guestPath));

      const confirm = async (close: () => Promise<void>, reopen: () => Promise<void>) => {
        await admit(files.guestPath, 'guest', 'guest-space');
        await saveSharedGameSession({ ...readerInput('X'), boardFlipped: false });
        const writes: string[] = [];
        let failB = true;
        GuestKeyValueStorage.prototype.setItem = async function setItem(key, value) {
          if (key === StorageKeys.gameSession.key) {
            writes.push(value.includes('"gameId":"B"') ? 'B' : value.includes('"gameId":"A"') ? 'A' : 'other');
            if (failB && value.includes('"gameId":"B"')) throw new Error('IO-B');
          }
          return originalSet.call(this, key, value);
        };
        const savingA = saveSharedGameSession(readerInput('A'));
        const savingB = saveSharedGameSession(readerInput('B'));
        const settled = await Promise.allSettled([savingA, savingB]);
        assert.equal(settled[0]?.status, 'fulfilled');
        assert.equal(settled[1]?.status, 'rejected');
        assert.deepEqual(writes, ['A', 'B']);
        assert.match(kv(files.guestPath, StorageKeys.gameSession.key) ?? '', /"gameId":"A"/);
        await assert.rejects(() => close(), /IO-B/);
        assert.equal(guestOwnerCloseAdmissionClosed(), false);
        failB = false;
        GuestKeyValueStorage.prototype.setItem = originalSet;
        const flushed = await flushSharedGameSession();
        assert.equal(flushed?.gameId, 'B');
        assert.equal(peekSharedGameSession()?.gameId, 'B');
        await close();
        await reopen();
        await admit(files.guestPath, 'guest', 'guest-space');
        assert.equal((await loadSharedGameSession('B'))?.gameId, 'B');
        assert.match(kv(files.guestPath, StorageKeys.gameSession.key) ?? '', /"gameId":"B"/);

        await saveSharedGameSession({ ...readerInput('B'), boardFlipped: false });
        let failRemove = true;
        GuestKeyValueStorage.prototype.removeItem = async function removeItem(key) {
          if (failRemove && key === StorageKeys.gameSession.key) throw new Error('clear_failed');
          return originalRemove.call(this, key);
        };
        await assert.rejects(() => clearSharedGameSession(), /clear_failed/);
        assert.equal(await loadSharedGameSession('B'), null);
        assert.equal(peekSharedGameSession(), null);
        assert.match(kv(files.guestPath, StorageKeys.gameSession.key) ?? '', /"gameId":"B"/);
        failRemove = false;
        GuestKeyValueStorage.prototype.removeItem = originalRemove;
        assert.equal(await flushSharedGameSession(), null);
        assert.equal(peekSharedGameSession(), null);
        assert.equal(kv(files.guestPath, StorageKeys.gameSession.key), null);
        await close();
        await reopen();
        await admit(files.guestPath, 'guest', 'guest-space');
        assert.equal(await loadSharedGameSession('B'), null);

        await saveSharedGameSession(readerInput('B'));
        let release!: () => void;
        let entered!: () => void;
        const gate = new Promise<void>((resolve) => {
          release = resolve;
        });
        const started = new Promise<void>((resolve) => {
          entered = resolve;
        });
        GuestKeyValueStorage.prototype.setItem = async function setItem(key, value) {
          if (key === StorageKeys.gameSession.key && value.includes('"gameId":"Y"')) {
            entered();
            await gate;
          }
          return originalSet.call(this, key, value);
        };
        const savingY = saveSharedGameSession(readerInput('Y'));
        await started;
        const loading = loadSharedGameSession('B');
        release();
        await savingY;
        assert.equal(await loading, null);
        const aligned = await flushSharedGameSession();
        assert.equal(aligned?.gameId, 'Y');
        assert.equal(peekSharedGameSession()?.gameId, 'Y');
        assert.match(kv(files.guestPath, StorageKeys.gameSession.key) ?? '', /"gameId":"Y"/);
        GuestKeyValueStorage.prototype.setItem = originalSet;
        await close();
        await reopen();
        await admit(files.guestPath, 'guest', 'guest-space');
        assert.equal((await loadSharedGameSession('Y'))?.gameId, 'Y');
        await closeGuestDatabaseForTests();
      };

      await confirm(
        () => beginGuestDatabaseRestore(),
        async () => {
          endGuestDatabaseRestore();
        },
      );
      await confirm(
        () => beginSqlitePreviewOwnerTransition(),
        async () => {
          endSqlitePreviewOwnerTransition();
        },
      );
    } finally {
      GuestKeyValueStorage.prototype.setItem = originalSet;
      GuestKeyValueStorage.prototype.removeItem = originalRemove;
      admitGuestAccessForTests(null);
      setGuestDatabaseOpenerForTests(null);
      endSqlitePreviewOwnerTransition();
      endGuestDatabaseRestore();
      await closeGuestDatabaseForTests();
      await removeSqlitePreviewTempRoot(files.root);
    }
  });

  it('reads another game during a deferred save and still closes the owner session', async () => {
    const files = await world();
    try {
      setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(files.guestPath));
      const probe = async (close: () => Promise<void>, reopen: () => Promise<void>) => {
        await admit(files.guestPath, 'guest', 'guest-space');
        scheduleSaveSharedGameSession({
          ...readerInput('A'),
          boardFlipped: true,
        });
        assert.equal(await loadSharedGameSession('B'), null);
        assert.equal((await loadSharedGameSession('A'))?.boardFlipped, true);
        const closing = close();
        const duringClose = loadSharedGameSession('B').then(
          (value) => value,
          (error: unknown) => {
            if (error instanceof Error && /sqlitepreview_restore_in_progress|sqlitepreview_stale_session/.test(error.message)) {
              return null;
            }
            throw error;
          },
        );
        await closing;
        assert.equal(await duringClose, null);
        await reopen();
        await admit(files.guestPath, 'guest', 'guest-space');
        assert.equal((await loadSharedGameSession('A'))?.boardFlipped, true);
        assert.equal(await loadSharedGameSession('B'), null);
        await closeGuestDatabaseForTests();
      };
      await probe(
        () => beginGuestDatabaseRestore(),
        async () => {
          endGuestDatabaseRestore();
        },
      );
      await probe(
        () => beginSqlitePreviewOwnerTransition(),
        async () => {
          endSqlitePreviewOwnerTransition();
        },
      );
    } finally {
      admitGuestAccessForTests(null);
      setGuestDatabaseOpenerForTests(null);
      endSqlitePreviewOwnerTransition();
      endGuestDatabaseRestore();
      await closeGuestDatabaseForTests();
      await removeSqlitePreviewTempRoot(files.root);
    }
  });

  it('keeps the saved reader position when restore closes and then ends without replacing the file', async () => {
    const files = await world();
    try {
      setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(files.guestPath));
      await admit(files.guestPath, 'guest', 'guest-space');
      await saveSharedGameSession({
        ...readerInput('kept-after-cancel'),
        boardFlipped: true,
      });
      await beginGuestDatabaseRestore();
      endGuestDatabaseRestore();
      await admit(files.guestPath, 'guest', 'guest-space');
      const restored = await loadSharedGameSession('kept-after-cancel');
      assert.equal(restored?.boardFlipped, true);
      await saveSharedGameSession(readerInput('after-cancel'));
      assert.equal((await loadSharedGameSession('after-cancel'))?.gameId, 'after-cancel');
    } finally {
      admitGuestAccessForTests(null);
      setGuestDatabaseOpenerForTests(null);
      endGuestDatabaseRestore();
      await closeGuestDatabaseForTests();
      await removeSqlitePreviewTempRoot(files.root);
    }
  });
});
