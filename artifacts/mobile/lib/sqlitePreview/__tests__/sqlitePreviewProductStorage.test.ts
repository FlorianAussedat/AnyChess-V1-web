import assert from 'node:assert/strict';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { NodeOpeningsSqlDatabase } from '../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { SQLITE_PREVIEW_DB_NAME } from '../constants.ts';
import {
  admitGuestAccessForTests,
  closeGuestDatabaseForTests,
  setGuestDatabaseOpenerForTests,
} from '../guestAccess.ts';
import { writeSyntheticGuestBusiness } from '../guestBusiness.ts';
import { ensureGuestLibrary } from '../guestLibrary.ts';
import { createGuestGameLibraryStore } from '../guestLibraryStore.ts';
import { GuestKeyValueStorage } from '../guestKeyValueStorage.ts';
import { createGuestOpeningFolder, importGuestOpeningPgn, listGuestOpeningFiles } from '../guestOpenings.ts';
import { loadRepertoireSnapshot } from '../../openingsSqlite/openingsCorpus.ts';
import { openOrCreateGuestSpace } from '../guestSpace.ts';
import { createNodeSqlitePreviewFs } from '../nodeFs.ts';
import { recordGuestProgress, readGuestProgress } from '../guestProgress.ts';

const SAMPLE = `[Event "Import Essai"]
[White "Joueuse"]
[Black "Joueur"]
[Result "1-0"]

1. d4 d5 2. c4 e6 1-0
`;

describe('SQLite preview historical storage adapters', () => {
  it('serves the conserved library, PGN import, openings, preferences, and progress from guest SQLite', async () => {
    const root = await mkdtemp(join(tmpdir(), 'sqlitepreview-product-'));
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
      createSpaceId: () => 'guest-product',
    };
    try {
      const created = await openOrCreateGuestSpace(deps);
      assert.equal(created.status, 'created');
      const seed = NodeOpeningsSqlDatabase.open(dbPath);
      await writeSyntheticGuestBusiness(seed, 'guest-product');
      await ensureGuestLibrary(seed, 'guest-product');
      const folder = await createGuestOpeningFolder(seed, 'Italienne');
      await importGuestOpeningPgn(seed, folder.id, 'Giuoco', '1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5');
      await seed.close();

      setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(dbPath));
      admitGuestAccessForTests(created);

      const store = createGuestGameLibraryStore();
      const conserved = await store.getGame('game-essai');
      assert.equal(conserved?.moves.map((move) => move.san).join(' '), 'e4 e5 Nf3 Nc6 Bb5 a6');
      const imported = await store.importPgnText(SAMPLE, 'essai.pgn');
      assert.equal(imported.imported.length, 1);
      const reopenedGame = await store.getGame(imported.imported[0]!.id);
      assert.equal(reopenedGame?.moves.map((move) => move.san).join(' '), 'd4 d5 c4 e6');

      const kv = new GuestKeyValueStorage();
      await kv.setItem('anychess.preferences.user.v1', JSON.stringify({ language: 'en' }));
      await recordGuestProgress({ classicGames: 1, openingAttempts: 1, openingSuccesses: 1 });

      const again = NodeOpeningsSqlDatabase.open(dbPath);
      const repertoire = await loadRepertoireSnapshot(again);
      const files = await listGuestOpeningFiles(again, folder.id);
      assert.equal(files[0]?.moves.join(' '), 'e4 e5 Nf3 Nc6 Bc4 Bc5');
      assert.equal(repertoire.files.some((file) => file.pgnText?.includes('Bc4') || file.id === files[0]?.id), true);
      await again.close();

      assert.equal(await kv.getItem('anychess.preferences.user.v1'), JSON.stringify({ language: 'en' }));
      const progress = await readGuestProgress();
      assert.equal(progress.classicGames, 1);
      assert.equal(progress.openingSuccesses, 1);
      const library = await store.getSnapshot();
      assert.equal(library.games.some((game) => game.id === 'game-essai'), true);
      assert.equal(library.games.some((game) => game.id === imported.imported[0]!.id), true);
    } finally {
      await closeGuestDatabaseForTests();
      admitGuestAccessForTests(null);
      setGuestDatabaseOpenerForTests(null);
      await rm(root, { recursive: true, force: true });
    }
  });
});
