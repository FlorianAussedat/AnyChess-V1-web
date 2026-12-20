import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { NodeOpeningsSqlDatabase } from '../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { SQLITE_PREVIEW_DB_NAME } from '../constants.ts';
import { SqlitePreviewError, sqlitePreviewFailureKind } from '../errors.ts';
import { writeSyntheticGuestBusiness } from '../guestBusiness.ts';
import {
  createGuestFolder,
  deleteGuestFolder,
  ensureGuestLibrary,
  importGuestPgn,
  listAllGuestGames,
  listGuestFolders,
  listGuestGames,
  moveGuestGame,
  renameGuestFolder,
  renameGuestGame,
} from '../guestLibrary.ts';
import { replayGuestGame } from '../guestReplay.ts';
import { openOrCreateGuestSpace } from '../guestSpace.ts';
import { createNodeSqlitePreviewFs } from '../nodeFs.ts';

const SAMPLE = `[Event "Import Essai"]
[White "Joueuse"]
[Black "Joueur"]
[Result "1-0"]

1. d4 d5 2. c4 e6 1-0
`;

const VC1_MOVES = 'e4 e5 Nf3 Nc6 Bb5 a6';
const IMPORTED_MOVES = 'd4 d5 c4 e6';

async function withGuestLibrary(
  run: (ctx: {
    root: string;
    dbPath: string;
    deps: {
      fs: ReturnType<typeof createNodeSqlitePreviewFs>;
      databasePresence: () => Promise<'present' | 'absent'>;
      openDatabase: () => Promise<NodeOpeningsSqlDatabase>;
      createSpaceId: () => string;
    };
  }) => Promise<void>,
) {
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
    await run({ root, dbPath, deps });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

describe('SQLite preview guest library', () => {
  it('adopts the synthetic game, imports a PGN, and reopens the same library', async () => {
    await withGuestLibrary(async ({ dbPath, deps }) => {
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
      assert.equal(moved.some((game) => game.moves.join(' ') === IMPORTED_MOVES), true);
      assert.equal(moved.some((game) => game.moves.join(' ') === VC1_MOVES), true);
      await againDb.close();
    });
  });

  it('keeps an empty folder name recoverable and continues the library afterwards', async () => {
    await withGuestLibrary(async ({ dbPath, deps }) => {
      assert.equal((await openOrCreateGuestSpace(deps)).status, 'created');
      const db = NodeOpeningsSqlDatabase.open(dbPath);
      await writeSyntheticGuestBusiness(db, 'guest-lib');
      await ensureGuestLibrary(db, 'guest-lib');
      const before = await listAllGuestGames(db, 'guest-lib');
      assert.equal(before.some((game) => game.id === 'game-essai' && game.moves.join(' ') === VC1_MOVES), true);

      await assert.rejects(() => createGuestFolder(db, 'guest-lib', '   '), (error: unknown) => {
        assert.equal(error instanceof SqlitePreviewError, true);
        assert.equal((error as SqlitePreviewError).code, 'sqlitepreview_folder_empty');
        assert.equal((error as SqlitePreviewError).protectedMode, false);
        assert.equal(sqlitePreviewFailureKind(error), 'input');
        return true;
      });
      assert.equal(sqlitePreviewFailureKind(new SqlitePreviewError('sqlitepreview_integrity_failed')), 'integrity');

      const created = await createGuestFolder(db, 'guest-lib', 'Après saisie');
      const imported = await importGuestPgn(db, 'guest-lib', created.id, SAMPLE);
      assert.equal(imported.imported, 1);
      const after = await listAllGuestGames(db, 'guest-lib');
      assert.equal(after.length, 2);
      assert.equal(after.some((game) => game.id === 'game-essai' && game.moves.join(' ') === VC1_MOVES), true);
      assert.equal(after.some((game) => game.moves.join(' ') === IMPORTED_MOVES), true);
      await db.close();

      const reopened = await openOrCreateGuestSpace(deps);
      assert.equal(reopened.status, 'reopened');
      assert.equal(reopened.spaceId, 'guest-lib');
      const againDb = NodeOpeningsSqlDatabase.open(dbPath);
      await ensureGuestLibrary(againDb, 'guest-lib');
      const conserved = await listAllGuestGames(againDb, 'guest-lib');
      assert.equal(conserved.some((game) => game.id === 'game-essai' && game.moves.join(' ') === VC1_MOVES), true);
      assert.equal(conserved.some((game) => game.moves.join(' ') === IMPORTED_MOVES), true);
      await againDb.close();
    });
  });

  it('moves a game only to the explicitly chosen destination folder', async () => {
    await withGuestLibrary(async ({ dbPath, deps }) => {
      assert.equal((await openOrCreateGuestSpace(deps)).status, 'created');
      const db = NodeOpeningsSqlDatabase.open(dbPath);
      await writeSyntheticGuestBusiness(db, 'guest-lib');
      await ensureGuestLibrary(db, 'guest-lib');
      const first = await createGuestFolder(db, 'guest-lib', 'Premier autre');
      const chosen = await createGuestFolder(db, 'guest-lib', 'Destination choisie');
      const imported = await importGuestPgn(db, 'guest-lib', first.id, SAMPLE);
      assert.equal(imported.imported, 1);
      const game = (await listGuestGames(db, 'guest-lib', first.id))[0];
      assert.ok(game);
      const folders = await listGuestFolders(db, 'guest-lib');
      const automatic = folders.find((folder) => folder.id !== game.folderId);
      assert.ok(automatic);
      assert.notEqual(automatic.id, chosen.id);
      await moveGuestGame(db, 'guest-lib', game.id, chosen.id);
      assert.equal((await listGuestGames(db, 'guest-lib', first.id)).length, 0);
      assert.equal((await listGuestGames(db, 'guest-lib', chosen.id))[0]?.id, game.id);
      assert.equal((await listGuestGames(db, 'guest-lib', automatic.id)).some((item) => item.id === game.id), false);
      await db.close();
    });
  });

  it('renames folders and games, and deleting a folder keeps both games', async () => {
    await withGuestLibrary(async ({ dbPath, deps }) => {
      assert.equal((await openOrCreateGuestSpace(deps)).status, 'created');
      const db = NodeOpeningsSqlDatabase.open(dbPath);
      await writeSyntheticGuestBusiness(db, 'guest-lib');
      await ensureGuestLibrary(db, 'guest-lib');
      const created = await createGuestFolder(db, 'guest-lib', 'Temporaire');
      await renameGuestFolder(db, 'guest-lib', created.id, 'Classées');
      await importGuestPgn(db, 'guest-lib', created.id, SAMPLE);
      const imported = (await listGuestGames(db, 'guest-lib', created.id))[0];
      assert.ok(imported);
      await renameGuestGame(db, 'guest-lib', imported.id, 'Partie importée');
      await assert.rejects(() => renameGuestFolder(db, 'guest-lib', 'folder_system_unfiled', 'Inbox'), /folder_reserved/);
      assert.equal(sqlitePreviewFailureKind(new SqlitePreviewError('sqlitepreview_folder_reserved', false)), 'input');
      await deleteGuestFolder(db, 'guest-lib', created.id);
      const all = await listAllGuestGames(db, 'guest-lib');
      assert.equal(all.length, 2);
      assert.equal(all.some((game) => game.id === 'game-essai' && game.moves.join(' ') === VC1_MOVES), true);
      const moved = all.find((game) => game.id === imported.id);
      assert.equal(moved?.displayName, 'Partie importée');
      assert.equal(moved?.folderId, 'folder_system_unfiled');
      const review = replayGuestGame('start', ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6'], 6);
      assert.equal(review.san, 'a6');
      assert.match(review.fen, /r1bqkbnr/);
      await db.close();
    });
  });

  it('keeps recoverable input errors out of library protection in the preview screen', () => {
    const root = join(dirname(fileURLToPath(import.meta.url)), '..');
    const screen = readFileSync(join(root, 'SqlitePreviewRoot.tsx'), 'utf8');
    const reader = readFileSync(join(root, '../../sqlitePreview/app/parties/[gameId].tsx'), 'utf8');
    assert.match(screen, /sqlitePreviewFailureKind/);
    assert.match(screen, /inputError/);
    assert.match(screen, /Déplacer vers/);
    assert.doesNotMatch(screen, /folders\.find\(\(folder\) => folder\.id !== selected\.folderId\)/);
    assert.doesNotMatch(screen, /Déplacer vers un autre dossier/);
    assert.match(screen, /protectedMode = boot\?\.status === 'protected' \|\| error != null/);
    assert.doesNotMatch(screen, /protectedMode = .*inputError/);
    assert.match(reader, /Déplacer vers/);
    assert.doesNotMatch(reader, /folders\.find\(\(folder\) => folder\.id !==/);
  });
});
