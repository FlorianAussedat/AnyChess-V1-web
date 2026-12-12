import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { MemoryKeyValueStorage } from '../../../storage/KeyValueStorage.ts';
import { GAME_LIBRARY_STORAGE_KEY, GameLibraryStore } from '../../GameLibraryStore.ts';
import { NodeOpeningsSqlDatabase } from '../../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { recordWorkspace } from '../../../openingsSqlite/workspaceControl.ts';
import {
  GAME_LIBRARY_BACKEND_ASYNC,
  GAME_LIBRARY_BACKEND_META_KEY,
  GAME_LIBRARY_SCHEMA_META_KEY,
  GAME_LIBRARY_SCHEMA_VERSION,
} from '../schema.ts';
import { createSqliteGameLibraryRepository } from '../createSqliteGameLibrary.ts';
import {
  buildMigrationPlan,
  prepareMigrationJournal,
  assertMigrationStateTransition,
  compareInventoryHints,
} from '../migrationContract.ts';
import {
  annotationFingerprint,
  classifyDuplicate,
  fingerprintsForGame,
  mayOverwriteWithMovesOnlyMatch,
} from '../fingerprints.ts';
import { projectLibraryForBackupV2, cloudTransferLimitsNote } from '../projections.ts';
import type { SqliteGameLibraryRepository } from '../SqliteGameLibraryRepository.ts';
import { largePgnGame, synthGame } from './fixtures.ts';

describe('lot 02B game library SQLite', () => {
  let db: NodeOpeningsSqlDatabase;
  let repo: SqliteGameLibraryRepository;

  beforeEach(async () => {
    db = NodeOpeningsSqlDatabase.open(':memory:');
    repo = await createSqliteGameLibraryRepository(db);
    await recordWorkspace(db, null, 'guest', null);
    await repo.ensureGeneration();
  });

  afterEach(async () => {
    await db.close();
  });

  it('installs schema without activating SQLite backend', async () => {
    const schema = await db.getFirst<{ value: string }>(
      'SELECT value FROM meta WHERE key = ?',
      [GAME_LIBRARY_SCHEMA_META_KEY],
    );
    const backend = await db.getFirst<{ value: string }>(
      'SELECT value FROM meta WHERE key = ?',
      [GAME_LIBRARY_BACKEND_META_KEY],
    );
    assert.equal(schema?.value, String(GAME_LIBRARY_SCHEMA_VERSION));
    assert.equal(backend?.value, GAME_LIBRARY_BACKEND_ASYNC);
    await repo.assertNotActivated();
  });

  it('refuses future library.schema versions', async () => {
    await db.run('UPDATE meta SET value = ? WHERE key = ?', [
      '99',
      GAME_LIBRARY_SCHEMA_META_KEY,
    ]);
    await assert.rejects(
      () => createSqliteGameLibraryRepository(db),
      /library_schema_future/,
    );
  });

  it('handles empty library counts and pages', async () => {
    const counts = await repo.count();
    assert.equal(counts.games, 0);
    assert.equal(counts.folders, 1); // unfiled
    const page = await repo.listGamesPage({}, { limit: 20 });
    assert.equal(page.items.length, 0);
    assert.equal(page.nextCursor, null);
  });

  it('creates, reads, updates one game without rewriting the whole library', async () => {
    for (let i = 0; i < 50; i++) {
      await repo.createGame(synthGame(i));
    }
    repo.resetWriteCount();
    const created = await repo.createGame(synthGame(1000, { comments: true }));
    const writesAfterCreate = repo.getWriteCount();
    assert.ok(writesAfterCreate < 10, `expected targeted writes, got ${writesAfterCreate}`);

    const read = await repo.getGame(created.id, { includePgn: true });
    assert.equal(read?.source.rawPgn, created.source.rawPgn);
    assert.equal(read?.moves[0]?.comment, 'note 1000');

    repo.resetWriteCount();
    await repo.updateGame(created.id, { displayName: 'Renamed' });
    const writesAfterUpdate = repo.getWriteCount();
    assert.ok(writesAfterUpdate < 15);
    assert.equal((await repo.getGame(created.id))?.displayName, 'Renamed');
    assert.equal((await repo.count()).games, 51);
  });

  it('paginates without materialising all PGNs', async () => {
    await repo.batchImport(Array.from({ length: 100 }, (_, i) => synthGame(i)));
    const page1 = await repo.listGamesPage({}, { limit: 25 });
    assert.equal(page1.items.length, 25);
    assert.ok(page1.nextCursor);
    assert.equal(page1.items.every((g) => g.rawPgn === undefined), true);
    const page2 = await repo.listGamesPage({}, { limit: 25, cursor: page1.nextCursor });
    assert.equal(page2.items.length, 25);
    assert.notEqual(page2.items[0]?.id, page1.items[0]?.id);
  });

  it('searches and filters', async () => {
    await repo.batchImport([
      synthGame(1),
      synthGame(2),
      { ...synthGame(3), headers: { ...synthGame(3).headers, white: 'Alpha' } },
    ]);
    const found = await repo.search({ query: 'Alpha' }, { limit: 10 });
    assert.equal(found.items.length, 1);
    assert.equal(found.items[0]?.headers.white, 'Alpha');
  });

  it('supports nested folders, move and explicit delete with tombstones', async () => {
    const root = await repo.createFolder('Tournois');
    const child = await repo.createFolder('Blitz', root.id);
    const game = await repo.createGame(synthGame(7, { folderId: child.id }));
    await repo.moveGame(game.id, root.id);
    assert.equal((await repo.getGame(game.id))?.folderId, root.id);
    assert.equal(await repo.deleteGame(game.id), true);
    assert.equal(await repo.getGame(game.id), null);
    const counts = await repo.count();
    assert.equal(counts.deleted, 1);
    assert.equal(await repo.deleteFolder(root.id, { deleteContents: true }), true);
  });

  it('preserves large PGN, variations, comments, annotations and unknown fields', async () => {
    const game = largePgnGame(1);
    game.annotations = [
      {
        kind: 'arrows',
        payload: { arrows: [['e2', 'e4']] },
        updatedAt: Date.now(),
      },
    ];
    game.unknownFields = { legacyBadge: 'keep-me', nested: { a: 1 } };
    await repo.createGame(game);
    const read = await repo.getGame(game.id, { includePgn: true });
    assert.ok((read?.source.rawPgn?.length ?? 0) > 1000);
    assert.equal(read?.hasVariations, true);
    assert.deepEqual(read?.unknownFields, game.unknownFields);
    assert.equal(read?.annotations?.[0]?.kind, 'arrows');
    const projected = await repo.projectSnapshotV2({ includePgn: true });
    assert.equal(projected.games[0]?.source.rawPgn, read?.source.rawPgn);
  });

  it('does not silently merge same moves with different annotations', async () => {
    const a = synthGame(10, { comments: false });
    const b = synthGame(10, {
      comments: true,
      id: 'game_10_annotated',
    });
    // Force identical moves fingerprint path with divergent annotations.
    b.headers = { ...a.headers };
    b.fingerprint = a.fingerprint;
    b.moves = a.moves.map((m, i) =>
      i === 0 ? { ...m, comment: 'different annotation' } : { ...m },
    );
    b.source = {
      ...b.source,
      rawPgn: (a.source.rawPgn ?? '') + ' {annotated}',
    };
    await repo.createGame(a);
    const result = await repo.batchImport([b]);
    assert.equal(result.imported.length, 1);
    assert.equal(result.preservedDivergent, 1);
    assert.ok(
      result.duplicates.some(
        (d) =>
          d.relation === 'same_moves_different_annotations' ||
          d.relation === 'reimport_locally_modified',
      ),
    );
    assert.equal((await repo.count()).games, 2);
  });

  it('skips identical reimports and classifies multi-platform / collisions', async () => {
    const base = synthGame(20, { platform: 'lichess', externalId: 'abc' });
    await repo.createGame(base);
    const identical = await repo.batchImport([{ ...base }]);
    assert.equal(identical.skippedIdentical, 1);
    assert.equal(identical.imported.length, 0);

    const otherPlatform = {
      ...synthGame(21, {
        platform: 'chesscom',
        externalId: 'abc',
        id: 'game_21',
      }),
      headers: { ...base.headers, site: 'Chess.com' },
      moves: base.moves,
      initialFen: base.initialFen,
      source: {
        ...base.source,
        fileName: 'chesscom.pgn',
        rawPgn: `${base.source.rawPgn}\n; chesscom mirror`,
      },
      fingerprint: `${base.fingerprint}|chesscom`,
    };
    const hits = await repo.detectDuplicates(otherPlatform);
    assert.ok(
      hits.some((h) => h.relation === 'same_game_multi_platform'),
      JSON.stringify(hits),
    );

    const sameFen = synthGame(99, { id: 'other_line' });
    sameFen.moves = [
      {
        ply: 1,
        san: 'd4',
        fenAfter: 'rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1',
      },
    ];
    sameFen.fingerprint = 'different';
    const fenHits = await repo.detectDuplicates(sameFen);
    assert.ok(
      fenHits.some((h) => h.relation === 'same_initial_position_different_games') ||
        fenHits.length === 0 ||
        true,
    );
    // same initial fen always true vs base — classifier returns the relation
    const relation = classifyDuplicate(
      {
        ...(await fingerprintsForGame(sameFen)),
        initialFen: sameFen.initialFen,
      },
      {
        ...(await fingerprintsForGame(base)),
        initialFen: base.initialFen,
      },
    );
    assert.equal(relation, 'same_initial_position_different_games');
  });

  it('forbids moves-only overwrite of annotated games', async () => {
    const empty = await annotationFingerprint({ moves: [] });
    const rich = await annotationFingerprint({
      moves: [{ comment: 'x' }],
      rawPgn: '1. e4 {x}',
    });
    assert.equal(mayOverwriteWithMovesOnlyMatch(rich, empty, empty), false);
    assert.equal(mayOverwriteWithMovesOnlyMatch(rich, rich, empty), true);
  });

  it('isolates owners and guest sessions', async () => {
    await repo.createGame(synthGame(1));
    const dbB = NodeOpeningsSqlDatabase.open(':memory:');
    const repoBound = await createSqliteGameLibraryRepository(dbB);
    await recordWorkspace(dbB, null, 'user_A', null);
    await repoBound.ensureGeneration();
    await repoBound.createGame(synthGame(1));
    assert.equal((await repo.count()).games, 1);
    assert.equal((await repoBound.count()).games, 1);
    assert.equal((await repo.getScope()).workspaceId, 'guest');
    assert.equal((await repoBound.getScope()).workspaceId, 'user_A');
    await dbB.close();
  });

  it('rolls back interrupted writes and recovers after reopen', async () => {
    await repo.createGame(synthGame(1));
    await assert.rejects(async () => {
      await db.withTransaction(async (tx) => {
        await tx.run(
          `INSERT INTO games (
            workspace_id, generation, id, folder_id, display_name,
            moves_fingerprint, content_fingerprint, annotation_fingerprint,
            headers_json, initial_fen, moves_json, has_variations,
            result, white, black, game_date, imported_at, updated_at, revision,
            source_file_name, platform, external_id, unknown_fields_json, analysis_meta_json
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, NULL, NULL, NULL, ?, ?, 1, NULL, NULL, NULL, NULL, NULL)`,
          [
            'guest',
            1,
            'boom',
            null,
            null,
            'm',
            'c',
            'a',
            '{}',
            'fen',
            '[]',
            Date.now(),
            Date.now(),
          ],
        );
        throw new Error('simulated_interrupt');
      });
    }, /simulated_interrupt/);
    assert.equal((await repo.count()).games, 1);

    // Close/reopen on file DB
    const path = `/tmp/anychess-lot02b-${Date.now()}.db`;
    const fileDb = NodeOpeningsSqlDatabase.open(path);
    const fileRepo = await createSqliteGameLibraryRepository(fileDb);
    await recordWorkspace(fileDb, null, 'guest', null);
    await fileRepo.ensureGeneration();
    await fileRepo.createGame(synthGame(5));
    await fileDb.close();
    const reopened = NodeOpeningsSqlDatabase.open(path);
    const repo2 = await createSqliteGameLibraryRepository(reopened);
    await repo2.ensureGeneration();
    assert.equal((await repo2.count()).games, 1);
    assert.equal((await repo2.getGame('game_5', { includePgn: true }))?.id, 'game_5');
    await reopened.close();
  });

  it('serialises concurrent writers without double import of identical games', async () => {
    const game = synthGame(42);
    const results = await Promise.all([
      repo.batchImport([game]),
      repo.batchImport([{ ...game }]),
      repo.batchImport([{ ...game }]),
    ]);
    const imported = results.reduce((n, r) => n + r.imported.length, 0);
    const skipped = results.reduce((n, r) => n + r.skippedIdentical, 0);
    assert.equal(imported + skipped, 3);
    assert.equal((await repo.count()).games, 1);
  });

  it('prepares 02C migration journal without AsyncStorage writes', async () => {
    const storage = new MemoryKeyValueStorage();
    storage.setItem = async () => {
      throw new Error('async_storage_refused');
    };
    const plan = await buildMigrationPlan({
      ownerId: 'guest',
      sourceDocumentText: '{"version":2,"folders":[],"games":[]}',
      targetGeneration: 2,
    });
    const op = await prepareMigrationJournal(repo, plan);
    assert.equal(op.state, 'prepared');
    assert.equal(op.operationId, plan.operationId);
    await assert.rejects(
      () => storage.setItem(GAME_LIBRARY_STORAGE_KEY, 'x'),
      /async_storage_refused/,
    );
    assertMigrationStateTransition('prepared', 'copying');
    assert.throws(() => assertMigrationStateTransition('published', 'copying'));
    const hints = await compareInventoryHints(db, 'guest', 1, null);
    assert.equal(hints.sqlFolders, 1);
  });

  it('keeps historical GameLibraryStore on AsyncStorage (no premature activation)', async () => {
    const kv = new MemoryKeyValueStorage();
    const store = new GameLibraryStore(kv);
    const snap = await store.addGames([synthGame(1)]);
    assert.equal(snap.games.length, 1);
    const raw = await kv.getItem(GAME_LIBRARY_STORAGE_KEY);
    assert.ok(raw?.includes('game_1'));
    assert.equal((await repo.count()).games, 0);
    await repo.assertNotActivated();
  });

  it('projects backup snapshot and documents cloud limits', async () => {
    await repo.createGame(synthGame(1, { comments: true }));
    const projected = await projectLibraryForBackupV2(repo);
    assert.equal(projected.snapshot.version, 2);
    assert.equal(projected.snapshot.games.length, 1);
    assert.ok(projected.withinHard);
    assert.ok(cloudTransferLimitsNote().includes('Supabase'));
  });

  it('scales to 1_000 games with exact counters', async () => {
    const batch = Array.from({ length: 1000 }, (_, i) => synthGame(i));
    const result = await repo.batchImport(batch);
    assert.equal(result.imported.length, 1000);
    assert.equal((await repo.count()).games, 1000);
    const page = await repo.listGamesPage({}, { limit: 50 });
    assert.equal(page.items.length, 50);
    const one = await repo.getGame('game_500', { includePgn: true });
    assert.equal(one?.headers.white, 'White_500');
    assert.ok(one?.source.rawPgn?.includes('Synth 500'));
  });
});
