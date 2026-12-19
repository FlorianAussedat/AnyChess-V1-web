import assert from 'node:assert/strict';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { NodeOpeningsSqlDatabase } from '../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { SQLITE_PREVIEW_DB_NAME } from '../constants.ts';
import { writeSyntheticGuestBusiness } from '../guestBusiness.ts';
import {
  createGuestFolder,
  ensureGuestLibrary,
  importGuestPgn,
  listGuestFolders,
  listGuestGames,
  moveGuestGame,
} from '../guestLibrary.ts';
import { openOrCreateGuestSpace } from '../guestSpace.ts';
import { createNodeSqlitePreviewFs } from '../nodeFs.ts';

const SAMPLE = `[Event "Import Essai"]
[White "Joueuse"]
[Black "Joueur"]
[Result "1-0"]

1. d4 d5 2. c4 e6 1-0
`;

describe('SQLite preview guest library', () => {
  it('adopts the synthetic game, imports a PGN, and reopens the same library', async () => {
    const root = await mkdtemp(join(tmpdir(), 'sqlitepreview-lib-'));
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
      createSpaceId: () => 'guest-lib',
    };
    try {
      assert.equal((await openOrCreateGuestSpace(deps)).status, 'created');
      const db = NodeOpeningsSqlDatabase.open(dbPath);
      await writeSyntheticGuestBusiness(db, 'guest-lib');
      await ensureGuestLibrary(db, 'guest-lib');
      const folders = await listGuestFolders(db, 'guest-lib');
      assert.equal(folders.some((folder) => folder.name === 'Dossier Essai'), true);
      const essai = folders.find((folder) => folder.name === 'Dossier Essai');
      assert.ok(essai);
      const adopted = await listGuestGames(db, 'guest-lib', essai.id);
      assert.deepEqual(adopted[0]?.moves, ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6']);

      const created = await createGuestFolder(db, 'guest-lib', 'Parties Pixel');
      const imported = await importGuestPgn(db, 'guest-lib', created.id, SAMPLE);
      assert.equal(imported.imported, 1);
      const again = await importGuestPgn(db, 'guest-lib', created.id, SAMPLE);
      assert.equal(again.imported, 0);
      assert.equal(again.skippedDuplicates, 1);
      const stored = await listGuestGames(db, 'guest-lib', created.id);
      assert.deepEqual(stored[0]?.moves, ['d4', 'd5', 'c4', 'e6']);
      await moveGuestGame(db, 'guest-lib', stored[0]!.id, essai.id);
      await db.close();

      const reopened = await openOrCreateGuestSpace(deps);
      assert.equal(reopened.status, 'reopened');
      assert.equal(reopened.spaceId, 'guest-lib');
      const againDb = NodeOpeningsSqlDatabase.open(dbPath);
      await ensureGuestLibrary(againDb, 'guest-lib');
      const moved = await listGuestGames(againDb, 'guest-lib', essai.id);
      assert.equal(moved.some((game) => game.moves.join(' ') === 'd4 d5 c4 e6'), true);
      assert.equal(moved.some((game) => game.moves.join(' ') === 'e4 e5 Nf3 Nc6 Bb5 a6'), true);
      await againDb.close();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
