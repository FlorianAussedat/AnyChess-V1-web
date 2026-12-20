import assert from 'node:assert/strict';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { NodeOpeningsSqlDatabase } from '../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { SQLITE_PREVIEW_DB_NAME } from '../constants.ts';
import { writeSyntheticGuestBusiness } from '../guestBusiness.ts';
import { ensureGuestLibrary, getGuestGame, listAllGuestGames } from '../guestLibrary.ts';
import {
  createGuestOpeningFolder,
  importGuestOpeningPgn,
  listGuestOpeningFiles,
  listGuestOpeningFolders,
} from '../guestOpenings.ts';
import { fenAfterMoves } from '../guestBoard.ts';
import { guestPgnMastery, guestTrainingPaths } from '../guestMastery.ts';
import { isOpeningLineMastered, openingLineKey } from '../../repertoire/openingMastery.ts';
import { openOrCreateGuestSpace } from '../guestSpace.ts';
import { createNodeSqlitePreviewFs } from '../nodeFs.ts';

describe('SQLite preview product access', () => {
  it('keeps the vc1 game, stores openings and progress documents, and reopens them', async () => {
    const root = await mkdtemp(join(tmpdir(), 'sqlitepreview-app-'));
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
      createSpaceId: () => 'guest-app',
    };
    try {
      assert.equal((await openOrCreateGuestSpace(deps)).status, 'created');
      const db = NodeOpeningsSqlDatabase.open(dbPath);
      await writeSyntheticGuestBusiness(db, 'guest-app');
      await ensureGuestLibrary(db, 'guest-app');
      const game = await getGuestGame(db, 'guest-app', 'game-essai');
      assert.deepEqual(game?.moves, ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6']);
      const replay = fenAfterMoves(game!.initialFen, game!.moves, 6);
      assert.match(replay.fen, /r1bqkbnr/);

      const folder = await createGuestOpeningFolder(db, 'Italienne');
      await importGuestOpeningPgn(db, folder.id, 'Giuoco', '1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5');
      await db.run(
        `INSERT INTO kv_docs (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
        ['sqlitepreview.progress.v1', JSON.stringify({ openingAttempts: 1, openingSuccesses: 1, classicGames: 0 })],
      );
      await db.close();

      const reopened = await openOrCreateGuestSpace(deps);
      assert.equal(reopened.status, 'reopened');
      assert.equal(reopened.spaceId, 'guest-app');
      const again = NodeOpeningsSqlDatabase.open(dbPath);
      await ensureGuestLibrary(again, 'guest-app');
      const games = await listAllGuestGames(again, 'guest-app');
      assert.equal(games.some((item) => item.id === 'game-essai'), true);
      const folders = await listGuestOpeningFolders(again);
      const italienne = folders.find((item) => item.name === 'Italienne');
      assert.ok(italienne);
      const files = await listGuestOpeningFiles(again, italienne.id);
      assert.deepEqual(files[0]?.moves, ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5']);
      const paths = guestTrainingPaths(files[0]!.pgn);
      assert.equal(paths.length > 0, true);
      const key = openingLineKey(files[0]!.id, paths[0]!.id);
      await again.run(
        `INSERT INTO kv_docs (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
        ['sqlitepreview.opening-mastery.v1', JSON.stringify({ histories: { [key]: ['success', 'success', 'success', 'success', 'success'] } })],
      );
      const masteryRow = await again.getFirst<{ value: string }>('SELECT value FROM kv_docs WHERE key = ?', [
        'sqlitepreview.opening-mastery.v1',
      ]);
      const mastery = JSON.parse(masteryRow!.value) as { histories: Record<string, Array<'success' | 'failure'>> };
      assert.equal(isOpeningLineMastered(mastery.histories[key] ?? []), true);
      assert.equal(guestPgnMastery(files[0]!.id, files[0]!.pgn, mastery).masteredLines >= 1, true);
      const progress = await again.getFirst<{ value: string }>('SELECT value FROM kv_docs WHERE key = ?', [
        'sqlitepreview.progress.v1',
      ]);
      assert.match(progress?.value ?? '', /openingSuccesses/);
      await again.close();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
