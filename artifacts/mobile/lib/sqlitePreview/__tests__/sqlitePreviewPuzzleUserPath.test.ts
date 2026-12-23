/**
 * Real puzzle path on SQLite: three clean solves, a loss, the next solve,
 * an assisted solve, Records, and a restart. Temporary files only.
 */
import assert from 'node:assert/strict';
import { mkdtemp, stat } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { NodeOpeningsSqlDatabase } from '../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { bindOpeningsSqliteDatabase } from '../../openingsSqlite/openingsDbSingleton.ts';
import { puzzleAttemptStore } from '../../puzzles/PuzzleAttemptStore.ts';
import { puzzleHistoryStorage } from '../../puzzles/PuzzleHistoryStorage.ts';
import { puzzleStreakStore } from '../../puzzles/PuzzleStreakStore.ts';
import type { PuzzleHistoryRecord } from '../../puzzles/types.ts';
import { loadTacticsRecords } from '../../records/AnyChessRecords.ts';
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
import { createAccountSpace } from '../accountSpace.ts';
import { accountDatabaseName } from '../ownerFiles.ts';
import { requireActiveOwnerSession } from '../ownerSessionContext.ts';
import { installOwnerPrivateStores } from '../ownerPrivateStores.ts';
import { removeSqlitePreviewTempRoot } from './sqlitePreviewTempRoot.ts';

const mobileRoot = join(dirname(fileURLToPath(import.meta.url)), '../../..');

function record(id: string, solved: boolean, solutionRequested = false): PuzzleHistoryRecord {
  return {
    puzzleId: id,
    playedAt: '2026-12-23T00:00:00.000Z',
    solved,
    solvedWithoutHelp: solved && !solutionRequested,
    firstAttemptSuccess: solved && !solutionRequested,
    wrongChessMoves: solved && !solutionRequested ? 0 : 1,
    recognitionFailures: 0,
    solutionRequested,
    themes: [],
    rating: 1200,
  };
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

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function world() {
  const root = await mkdtemp(join(tmpdir(), 'sqlitepreview-puzzle-path-'));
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
  const accountPath = join(root, accountDatabaseName('acct-abababababab'));
  const account = NodeOpeningsSqlDatabase.open(accountPath);
  await createAccountSpace(account, 'acct-abababababab', 'account-space');
  await account.close();
  return { root, guestPath };
}

async function admit(path: string) {
  bindSqlitePreviewDatabaseOpener(async () => NodeOpeningsSqlDatabase.open(path));
  admitGuestAccessForTests(space('guest', 'guest-space'));
  bindOpeningsSqliteDatabase(await acquireGuestDatabase());
  installOwnerPrivateStores(requireActiveOwnerSession());
}

/** Same order as PuzzleContext: keep the finished result, then read the previous id, then commit. */
async function finishLikeContext(
  attemptId: string,
  history: PuzzleHistoryRecord,
  streak: { bandId: string; solved: boolean } | null,
) {
  const previous = await puzzleAttemptStore.getLastAttemptId();
  return puzzleAttemptStore.commit({
    attemptId,
    recentId: history.puzzleId,
    history,
    streak,
    expectedPreviousAttemptId: previous,
  });
}

describe('SQLite preview puzzle user path', { concurrency: false }, () => {
  it('keeps the finished attempt queued until the previous id is read and the next puzzle waits', () => {
    const ctx = readFileSync(join(mobileRoot, 'contexts/PuzzleContext.tsx'), 'utf8');
    const persist = ctx.slice(ctx.indexOf('const persistFinishedAttempt'), ctx.indexOf('const recordStreak'));
    const commit = ctx.slice(ctx.indexOf('const commitPendingAttempt'), ctx.indexOf('const waitForPuzzlePersist'));
    assert.match(persist, /pendingAttemptRef\.current = \{/);
    assert.match(persist, /previousIdReady: false/);
    assert.doesNotMatch(persist, /getLastAttemptId/);
    const installed = persist.indexOf('pendingAttemptRef.current = {');
    assert.ok(installed >= 0 && persist.indexOf('await commitPendingAttempt()', installed) > installed);
    assert.match(commit, /if \(!pending\.previousIdReady\)/);
    assert.match(commit, /getLastAttemptId\(\)/);
    assert.match(ctx, /const waitForPuzzlePersist/);
    assert.match(ctx, /if \(!\(await waitForPuzzlePersist\(\)\)\) return;/);
    assert.match(readFileSync(join(mobileRoot, 'app/records.tsx'), 'utf8'), /useFocusEffect/);
    assert.match(readFileSync(join(mobileRoot, 'app/puzzles/records.tsx'), 'utf8'), /useFocusEffect/);
  });

  it('records three solves, resets on loss, keeps the record, and survives restart', async () => {
    const files = await world();
    try {
      setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(files.guestPath));
      await admit(files.guestPath);

      const band = { bandId: 'all', solved: true };
      await finishLikeContext('win-1', record('p1', true), band);
      await finishLikeContext('win-2', record('p2', true), band);
      const third = await finishLikeContext('win-3', record('p3', true), band);
      assert.equal(third.streak?.current, 3);
      assert.equal(third.streak?.best, 3);
      assert.equal((await loadTacticsRecords()).bestByBand.all, 3);

      const loss = await finishLikeContext('loss-1', record('p-loss', false, true), { bandId: 'all', solved: false });
      assert.equal(loss.streak?.current, 0);
      assert.equal(loss.streak?.best, 3);
      assert.equal((await puzzleStreakStore.getSnapshot()).currentByBand.all, 0);
      assert.equal((await loadTacticsRecords()).bestByBand.all, 3);

      const again = await finishLikeContext('win-4', record('p4', true), band);
      assert.equal(again.streak?.current, 1);
      assert.equal(again.streak?.best, 3);

      await finishLikeContext('help-1', record('p-help', true), null);
      const afterHelp = await puzzleStreakStore.getSnapshot();
      assert.equal(afterHelp.currentByBand.all, 1);
      assert.equal(afterHelp.bestByBand.all, 3);

      await closeGuestDatabaseForTests();
      await admit(files.guestPath);
      const reopened = await loadTacticsRecords();
      assert.equal(reopened.currentByBand.all, 1);
      assert.equal(reopened.bestByBand.all, 3);
      assert.deepEqual(
        (await puzzleHistoryStorage.getHistory()).map((item) => item.puzzleId),
        ['p-help', 'p4', 'p-loss', 'p3', 'p2', 'p1'],
      );
    } finally {
      admitGuestAccessForTests(null);
      setGuestDatabaseOpenerForTests(null);
      await closeGuestDatabaseForTests();
      await removeSqlitePreviewTempRoot(files.root);
    }
  });

  it('rejects a loss that arrives after a later solve, so the next puzzle must wait', async () => {
    const files = await world();
    try {
      setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(files.guestPath));
      await admit(files.guestPath);

      await finishLikeContext('win-1', record('p1', true), { bandId: 'all', solved: true });
      await finishLikeContext('win-2', record('p2', true), { bandId: 'all', solved: true });
      await finishLikeContext('win-3', record('p3', true), { bandId: 'all', solved: true });
      const previous = await puzzleAttemptStore.getLastAttemptId();
      assert.equal(previous, 'win-3');

      // A success that starts before the loss is committed would become the new last attempt.
      await puzzleAttemptStore.commit({
        attemptId: 'win-early',
        recentId: 'p4',
        history: record('p4', true),
        streak: { bandId: 'all', solved: true },
        expectedPreviousAttemptId: previous,
      });
      await assert.rejects(
        () => puzzleAttemptStore.commit({
          attemptId: 'loss-late',
          recentId: 'p-loss',
          history: record('p-loss', false, true),
          streak: { bandId: 'all', solved: false },
          expectedPreviousAttemptId: previous,
        }),
        /puzzle_attempt_out_of_order/,
      );
      const snap = await puzzleStreakStore.getSnapshot();
      assert.equal(snap.currentByBand.all, 4);
      assert.equal(snap.bestByBand.all, 4);
    } finally {
      admitGuestAccessForTests(null);
      setGuestDatabaseOpenerForTests(null);
      await closeGuestDatabaseForTests();
      await removeSqlitePreviewTempRoot(files.root);
    }
  });
});
