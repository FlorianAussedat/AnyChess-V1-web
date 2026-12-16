import { fileURLToPath } from 'node:url';
/**
 * Lot 02B reliability pass — reproduction tests for owner isolation,
 * generations, transaction hygiene, folder integrity, JSON integrity,
 * deduplication and the migration journal.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type {
  OpeningsSqlDatabase,
  SqlValue,
} from '../../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { NodeOpeningsSqlDatabase } from '../../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { recordWorkspace } from '../../../openingsSqlite/workspaceControl.ts';
import { UNFILED_GAME_FOLDER_ID } from '../../unfiledFolder.ts';
import { createSqliteGameLibraryRepository } from '../createSqliteGameLibrary.ts';
import { fingerprintsForGame } from '../fingerprints.ts';
import {
  LIBRARY_CONTROL_GENERATION,
  META_ACTIVE_GENERATION,
  META_PREPARING_GENERATION,
} from '../generationMeta.ts';
import {
  buildMigrationPlan,
  prepareMigrationJournal,
} from '../migrationContract.ts';
import { projectLibraryForBackupV2 } from '../projections.ts';
import { SqliteGameLibraryRepository } from '../SqliteGameLibraryRepository.ts';
import type { StoredGameRecord } from '../types.ts';
import { synthGame } from './fixtures.ts';

const SHA_A = 'a'.repeat(64);
const STATIC_NODE_CRYPTO =
  /^\s*import\b[^;]*['"]node:crypto['"]|\brequire\(\s*['"]node:crypto['"]/m;

function plain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * Wraps a real DB and records every call made on the outer handle while a
 * transaction callback is running (that is the deadlock pattern on Expo).
 */
function strictTxDb(inner: NodeOpeningsSqlDatabase) {
  const violations: string[] = [];
  let inTx = 0;
  const guard = (label: string) => {
    if (inTx > 0) violations.push(label);
  };
  const txHandle: OpeningsSqlDatabase = {
    usable: true,
    exec: (sql) => inner.exec(sql),
    run: (sql, params) => inner.run(sql, params),
    getFirst: (sql, params) => inner.getFirst(sql, params),
    getAll: (sql, params) => inner.getAll(sql, params),
    withTransaction: (fn) => {
      violations.push('nested withTransaction');
      return inner.withTransaction(fn);
    },
    close: () => inner.close(),
  };
  const outer: OpeningsSqlDatabase = {
    usable: true,
    exec: (sql) => {
      guard(`exec ${sql.slice(0, 40)}`);
      return inner.exec(sql);
    },
    run: (sql, params?: readonly SqlValue[]) => {
      guard(`run ${sql.slice(0, 40)}`);
      return inner.run(sql, params);
    },
    getFirst: (sql, params) => {
      guard(`getFirst ${sql.slice(0, 40)}`);
      return inner.getFirst(sql, params);
    },
    getAll: (sql, params) => {
      guard(`getAll ${sql.slice(0, 40)}`);
      return inner.getAll(sql, params);
    },
    withTransaction: async (fn) => {
      guard('nested withTransaction');
      inTx += 1;
      try {
        return await inner.withTransaction(async () => fn(txHandle));
      } finally {
        inTx -= 1;
      }
    },
    close: () => inner.close(),
  };
  return { outer, violations };
}

function movesGame(index: number): StoredGameRecord {
  const base = synthGame(index);
  return {
    ...base,
    moves: [
      { ply: 1, san: 'e4', fenAfter: base.moves[0]!.fenAfter },
      { ply: 2, san: `m${index}`, fenAfter: base.moves[1]!.fenAfter },
    ],
  };
}

describe('lot 02B reliability: source hygiene', () => {
  it('fingerprints.ts has no static node:crypto import', () => {
    const source = readFileSync(fileURLToPath(new URL('../fingerprints.ts', import.meta.url).href), 'utf8');
    assert.equal(STATIC_NODE_CRYPTO.test(source), false);
  });

  it('SqliteGameLibraryRepository.ts has no node:crypto or parameter properties', () => {
    const source = readFileSync(fileURLToPath(new URL('../SqliteGameLibraryRepository.ts', import.meta.url).href), 'utf8');
    assert.equal(STATIC_NODE_CRYPTO.test(source), false);
    assert.equal(/constructor\(\s*(private|public|protected|readonly)\s/.test(source), false);
  });

  it('fingerprint digests are async and stable', async () => {
    const a = await fingerprintsForGame(synthGame(1));
    const b = await fingerprintsForGame(synthGame(1));
    assert.deepEqual(a, b);
    assert.match(a.rawPgnSha256, /^[0-9a-f]{64}$/);
  });
});

describe('lot 02B reliability: owner isolation and generations', () => {
  let db: NodeOpeningsSqlDatabase;
  let repo: SqliteGameLibraryRepository;

  beforeEach(async () => {
    db = NodeOpeningsSqlDatabase.open(':memory:');
    repo = await createSqliteGameLibraryRepository(db);
  });

  afterEach(async () => {
    await db.close();
  });

  it('never defaults to guest when the owner is unbound', async () => {
    await assert.rejects(() => repo.getScope(), /owner_unbound/);
    await assert.rejects(() => repo.ensureGeneration(), /owner_unbound/);
    await assert.rejects(() => repo.count(), /owner_unbound/);
    await assert.rejects(() => repo.createGame(synthGame(1)), /owner_unbound/);
    await assert.rejects(() => repo.listFolders(), /owner_unbound/);
    await assert.rejects(() => repo.projectSnapshotV2(), /owner_unbound/);
    await assert.rejects(
      () => repo.batchImport([synthGame(1)]),
      /owner_unbound/,
    );
    const rows = await db.getAll('SELECT * FROM game_library_meta');
    assert.equal(rows.length, 0);
    const folders = await db.getAll('SELECT * FROM game_folders');
    assert.equal(folders.length, 0);
  });

  it('createSqliteGameLibraryRepository does not bind a generation', async () => {
    const rows = await db.getAll('SELECT * FROM game_library_meta');
    assert.equal(rows.length, 0);
  });

  it('refuses a pending owner switch', async () => {
    await recordWorkspace(db, null, 'user_A', null);
    await repo.ensureGeneration();
    await recordWorkspace(db, { version: 1, owner: 'user_A', pending: null }, 'user_A', 'user_B');
    await assert.rejects(() => repo.count(), /owner_pending/);
    await assert.rejects(() => repo.createGame(synthGame(1)), /owner_pending/);
  });

  it('detects a stale cached scope after the owner changes', async () => {
    await recordWorkspace(db, null, 'user_A', null);
    await repo.ensureGeneration();
    await repo.createGame(synthGame(1));
    assert.equal((await repo.count()).games, 1);

    await recordWorkspace(
      db,
      { version: 1, owner: 'user_A', pending: null },
      'user_B',
      null,
    );
    await assert.rejects(() => repo.count(), /owner_mismatch/);
    assert.equal(repo.isRetired(), true);

    // Retired instance must not rebind to B on its own.
    await assert.rejects(() => repo.createGame(synthGame(2)), /repository_retired/);
    await assert.rejects(() => repo.getScope(), /repository_retired/);
    await assert.rejects(() => repo.ensureGeneration(), /repository_retired/);
    await assert.rejects(() => repo.count(), /repository_retired/);

    const aRows = await db.getAll<{ c: number }>(
      `SELECT COUNT(*) AS c FROM games WHERE workspace_id = 'user_A'`,
    );
    assert.equal(Number(aRows[0]?.c), 1);

    // Controlled reattach, then B starts empty.
    await assert.rejects(() => repo.reattachToBoundOwner(), /generation_unbound/);
    const scopeB = await repo.ensureGeneration();
    assert.equal(scopeB.workspaceId, 'user_B');
    assert.equal((await repo.count()).games, 0);
    assert.equal(await repo.getGame('game_1'), null);
  });

  it('invalidateScope clears the cached hint without losing the bound owner', async () => {
    await recordWorkspace(db, null, 'user_A', null);
    await repo.ensureGeneration();
    repo.invalidateScope();
    assert.equal((await repo.getScope()).workspaceId, 'user_A');
  });

  it('stores generation control meta at generation 0 only', async () => {
    await recordWorkspace(db, null, 'user_A', null);
    const scope = await repo.ensureGeneration();
    assert.equal(scope.generation, 1);
    const meta = await db.getAll<{ workspace_id: string; generation: number; key: string; value: string }>(
      'SELECT workspace_id, generation, key, value FROM game_library_meta',
    );
    assert.deepEqual(plain(meta), [
      {
        workspace_id: 'user_A',
        generation: LIBRARY_CONTROL_GENERATION,
        key: META_ACTIVE_GENERATION,
        value: '1',
      },
    ]);
    const unfiled = await db.getFirst<{ name: string; generation: number }>(
      `SELECT name, generation FROM game_folders
       WHERE workspace_id = 'user_A' AND system_key = 'unfiled'`,
    );
    assert.equal(unfiled?.generation, 1);
    assert.equal(unfiled?.name, 'Non classées');
    const folder = await repo.getFolder(UNFILED_GAME_FOLDER_ID);
    assert.equal(folder?.systemKey, 'unfiled');
  });

  it('ensureGeneration is idempotent and never rewinds active', async () => {
    await recordWorkspace(db, null, 'user_A', null);
    await repo.ensureGeneration();
    await assert.rejects(() => repo.ensureActiveGeneration(3), /generation_publish_forbidden/);
    await assert.rejects(repo.ensureActiveGeneration(3,{allowPublish:true,reason:'test'}),/generation_publish_forbidden/);
    await db.run("UPDATE game_library_meta SET value='3' WHERE key='active_generation'");
    await assert.rejects(repo.count(),/owner_mismatch/);
    await repo.reattachToBoundOwner();
    const again = await repo.ensureGeneration();
    assert.equal(again.generation, 3);
    assert.equal((await repo.getScope()).generation, 3);
  });

  it('prepareGeneration records the target without moving active', async () => {
    await recordWorkspace(db, null, 'user_A', null);
    await repo.ensureGeneration();
    await repo.createGame(synthGame(1));
    const prepared = await repo.prepareGeneration(2);
    assert.deepEqual(prepared, { workspaceId: 'user_A', generation: 2 });
    assert.equal((await repo.getScope()).generation, 1);
    const meta = await db.getAll<{ generation: number; key: string; value: string }>(
      `SELECT generation, key, value FROM game_library_meta
       WHERE workspace_id = 'user_A' ORDER BY key`,
    );
    assert.deepEqual(plain(meta), [
      { generation: 0, key: META_ACTIVE_GENERATION, value: '1' },
      { generation: 0, key: META_PREPARING_GENERATION, value: '2' },
    ]);
    const folders = await db.getAll<{ id: string }>(
      `SELECT id FROM game_folders WHERE workspace_id = 'user_A' AND generation = 2`,
    );
    assert.deepEqual(folders.map((f) => f.id), [UNFILED_GAME_FOLDER_ID]);
    const games = await db.getFirst<{ c: number }>(
      `SELECT COUNT(*) AS c FROM games WHERE generation = 2`,
    );
    assert.equal(Number(games?.c), 0);
    assert.equal((await repo.count()).games, 1);

    await assert.rejects(() => repo.prepareGeneration(1), /generation_is_active/);
    await assert.rejects(() => repo.prepareGeneration(0), /generation_invalid/);
    await assert.rejects(() => repo.prepareGeneration(1.5), /generation_invalid/);
  });

  it('never publishes the sqlite backend', async () => {
    await recordWorkspace(db, null, 'user_A', null);
    await repo.ensureGeneration();
    await repo.prepareGeneration(2);
    await assert.rejects(repo.ensureActiveGeneration(2,{allowPublish:true,reason:'migration_02c'}),/generation_publish_forbidden/);
    await repo.assertNotActivated();
  });
});

describe('lot 02B reliability: transactions, folders, JSON, dedup', () => {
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

  it('never touches the outer handle while a transaction is open', async () => {
    const { outer, violations } = strictTxDb(db);
    const strict = new SqliteGameLibraryRepository(outer);
    const folder = await strict.createFolder('Dossier');
    await strict.createGame(synthGame(1));
    const result = await strict.batchImport([
      synthGame(2),
      synthGame(3, { folderId: folder.id }),
      { ...synthGame(2) },
    ]);
    assert.equal(result.imported.length, 2);
    assert.equal(result.skippedIdentical, 1);
    await strict.updateGame('game_2', { displayName: 'x' });
    await strict.moveGame('game_2', folder.id);
    await strict.detectDuplicates(synthGame(9));
    await strict.updateFolder(folder.id, { name: 'Renamed' });
    await strict.projectSnapshotV2();
    await strict.listGamesPage({}, { limit: 5 });
    await strict.deleteGame('game_2');
    await strict.deleteFolder(folder.id);
    assert.deepEqual(violations, []);
  });

  it('batchImport assigns the unfiled folder to games without folderId', async () => {
    const result = await repo.batchImport([synthGame(1), synthGame(2)]);
    assert.equal(result.imported.length, 2);
    assert.equal(result.imported[0]?.folderId, UNFILED_GAME_FOLDER_ID);
    assert.equal((await repo.getGame('game_2'))?.folderId, UNFILED_GAME_FOLDER_ID);
  });

  it('refuses folder cycles and invalid parents', async () => {
    const a = await repo.createFolder('A');
    const b = await repo.createFolder('B', a.id);
    const c = await repo.createFolder('C', b.id);
    await assert.rejects(() => repo.updateFolder(a.id, { parentId: a.id }), /folder_cycle/);
    await assert.rejects(() => repo.updateFolder(a.id, { parentId: c.id }), /folder_cycle/);
    await assert.rejects(() => repo.updateFolder(a.id, { parentId: b.id }), /folder_cycle/);
    await assert.rejects(
      () => repo.updateFolder(c.id, { parentId: 'nope' }),
      /folder_parent_missing/,
    );
    const moved = await repo.updateFolder(c.id, { parentId: a.id });
    assert.equal(moved?.parentId, a.id);
    assert.equal(await repo.updateFolder(UNFILED_GAME_FOLDER_ID, { name: 'x' }), null);
    assert.equal(await repo.deleteFolder(UNFILED_GAME_FOLDER_ID), false);
  });

  it('refuses a parent that belongs to another generation', async () => {
    const a = await repo.createFolder('A');
    await repo.prepareGeneration(2);
    await db.run(
      `INSERT INTO game_folders
        (workspace_id, generation, id, name, parent_id, system_key, sort_index, created_at, updated_at, revision)
       VALUES ('guest', 2, 'g2_folder', 'G2', NULL, NULL, NULL, 1, 1, 1)`,
    );
    await assert.rejects(
      () => repo.updateFolder(a.id, { parentId: 'g2_folder' }),
      /folder_parent_missing/,
    );
  });

  it('detects pre-existing folder cycles instead of looping', async () => {
    const a = await repo.createFolder('A');
    const b = await repo.createFolder('B', a.id);
    await db.run(
      `UPDATE game_folders SET parent_id = ? WHERE workspace_id = 'guest' AND id = ?`,
      [b.id, a.id],
    );
    await assert.rejects(() => repo.deleteFolder(a.id), /folder_cycle/);
    assert.equal((await repo.count()).folders, 3);
  });

  it('throws on corrupt JSON instead of treating it as absence', async () => {
    await repo.createGame(synthGame(1));
    await repo.createGame(synthGame(2));
    await db.run(`UPDATE games SET moves_json = '{bad' WHERE id = 'game_1'`);
    await assert.rejects(() => repo.getGame('game_1'), /json_invalid:games\.moves_json/);
    await assert.rejects(() => repo.projectSnapshotV2(), /projection_incomplete/);
    await assert.rejects(() => projectLibraryForBackupV2(repo), /projection_incomplete/);
    await db.run(`UPDATE games SET moves_json = '[]', headers_json = 'nope' WHERE id = 'game_1'`);
    await assert.rejects(() => repo.getGame('game_1'), /json_invalid:games\.headers_json/);
    await assert.rejects(
      () => repo.listGamesPage({}, { limit: 10 }),
      /json_invalid:games\.headers_json/,
    );
  });

  it('throws on corrupt optional JSON and annotation payloads', async () => {
    const game = synthGame(1, {
      annotations: [{ kind: 'arrows', payload: { a: 1 }, updatedAt: 1 }],
      unknown: { k: 'v' },
    });
    await repo.createGame(game);
    await db.run(`UPDATE games SET unknown_fields_json = '{oops' WHERE id = 'game_1'`);
    await assert.rejects(() => repo.getGame('game_1'), /json_invalid:games\.unknown_fields_json/);
    await db.run(`UPDATE games SET unknown_fields_json = NULL WHERE id = 'game_1'`);
    await db.run(`UPDATE game_annotations SET payload_json = '{oops' WHERE game_id = 'game_1'`);
    await assert.rejects(() => repo.getGame('game_1'), /json_invalid:game_annotations/);
  });

  it('throws source_missing and never projects an empty PGN silently', async () => {
    await repo.createGame(synthGame(1));
    await repo.createGame(synthGame(2));
    await db.run(`DELETE FROM game_sources WHERE game_id = 'game_1'`);
    await assert.rejects(() => repo.getGame('game_1'), /source_missing/);
    assert.equal((await repo.getGame('game_1', { includePgn: false }))?.id, 'game_1');
    await assert.rejects(() => repo.projectSnapshotV2({ includePgn: true }), /projection_incomplete/);
    const light = await repo.projectSnapshotV2({ includePgn: false });
    assert.equal(light.games.length, 2);
  });

  it('fingerprints include annotations, analysis, unknown fields and variations', async () => {
    const plain = await fingerprintsForGame(synthGame(1));
    const annotated = await fingerprintsForGame(
      synthGame(1, {
        annotations: [{ kind: 'arrows', payload: { x: 1 }, updatedAt: 5 }],
      }),
    );
    const unknown = await fingerprintsForGame(synthGame(1, { unknown: { a: 1 } }));
    const variations = await fingerprintsForGame(synthGame(1, { variations: true }));
    assert.equal(plain.content, annotated.content);
    assert.notEqual(plain.annotation, annotated.annotation);
    assert.notEqual(plain.annotation, unknown.annotation);
    assert.notEqual(plain.annotation, variations.annotation);
    assert.notEqual(plain.identity, annotated.identity);
  });

  it('same id with different annotations is divergent, never identical', async () => {
    await repo.createGame(synthGame(1));
    const result = await repo.batchImport([
      synthGame(1, {
        annotations: [{ kind: 'arrows', payload: { x: 1 }, updatedAt: 5 }],
      }),
    ]);
    assert.equal(result.skippedIdentical, 0);
    assert.equal(result.preservedDivergent, 1);
    assert.equal(result.imported.length, 0);
    assert.equal((await repo.getGame('game_1'))?.annotations, undefined);
  });

  it('same id with missing source fingerprint is not claimed identical', async () => {
    await repo.createGame(synthGame(1));
    await db.run(`DELETE FROM game_sources WHERE game_id = 'game_1'`);
    const result = await repo.batchImport([synthGame(1)]);
    assert.equal(result.skippedIdentical, 0);
    assert.equal(result.preservedDivergent, 1);
  });

  it('qualifies external ids by platform', async () => {
    await repo.createGame({ ...movesGame(1), platform: 'lichess', externalId: 'abc' });
    const otherPlatform = {
      ...movesGame(2),
      platform: 'chesscom' as const,
      externalId: 'abc',
    };
    assert.deepEqual(await repo.detectDuplicates(otherPlatform), []);
    const samePlatform = {
      ...movesGame(2),
      platform: 'lichess' as const,
      externalId: 'abc',
    };
    const hits = await repo.detectDuplicates(samePlatform);
    assert.equal(hits.length, 1);
    assert.equal(hits[0]?.existingId, 'game_1');
    assert.equal(hits[0]?.relation, 'reimport_locally_modified');
  });

  it('does not index duplicate candidates by initial FEN (perf sanity)', async () => {
    const n = 1500;
    const games = Array.from({ length: n }, (_, i) => movesGame(i));
    const start = performance.now();
    const result = await repo.batchImport(games);
    const elapsed = performance.now() - start;
    assert.equal(result.imported.length, n);
    assert.equal(result.duplicates.length, 0);
    assert.equal(result.preservedDivergent, 0);
    assert.ok(elapsed < 30_000, `batchImport too slow: ${Math.round(elapsed)}ms`);
    const hits = await repo.detectDuplicates({ ...movesGame(0), id: 'probe', fingerprint: 'p' });
    assert.ok(hits.every((h) => h.relation !== 'same_initial_position_different_games'));
  });

  it('keeps writes targeted (writeCount helpers)', async () => {
    repo.resetWriteCount();
    await repo.createGame(synthGame(1));
    assert.ok(repo.getWriteCount() > 0 && repo.getWriteCount() < 10);
  });
});

describe('lot 02B reliability: migration journal', () => {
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

  const counters = {
    foldersCopied: 0,
    gamesCopied: 0,
    sourcesCopied: 0,
    annotationsCopied: 0,
    deletedCopied: 0,
    bytesCopied: 0,
  };

  function input(overrides: Record<string, unknown> = {}) {
    return {
      operationId: 'op1',
      ownerId: 'guest',
      sourceRevision: SHA_A,
      targetGeneration: 2,
      progressCursor: null,
      counters: { ...counters },
      digests: {},
      ...overrides,
    } as Parameters<SqliteGameLibraryRepository['prepareMigrationOperation']>[0];
  }

  it('plans distinguish unreadable source from empty document', async () => {
    const empty = await buildMigrationPlan({
      ownerId: 'guest',
      sourceDocumentText: '',
      targetGeneration: 2,
    });
    const unreadable = await buildMigrationPlan({
      ownerId: 'guest',
      sourceDocumentText: null,
      targetGeneration: 2,
    });
    assert.notEqual(empty.sourceRevision, unreadable.sourceRevision);
    assert.ok(unreadable.sourceRevision.startsWith('unreadable:'));
    assert.match(empty.sourceRevision, /^[0-9a-f]{64}$/);
    assert.notEqual(empty.operationId, unreadable.operationId);
    const op = await prepareMigrationJournal(repo, unreadable);
    assert.equal(op.sourceRevision, unreadable.sourceRevision);
    assert.deepEqual(op.digests, {});
  });

  it('refuses invalid preparations', async () => {
    await assert.rejects(
      () => repo.prepareMigrationOperation(input({ ownerId: 'other' })),
      /owner_mismatch/,
    );
    await assert.rejects(
      () => repo.prepareMigrationOperation(input({ targetGeneration: 1 })),
      /migration_target_generation_active/,
    );
    await assert.rejects(
      () => repo.prepareMigrationOperation(input({ targetGeneration: 0 })),
      /migration_target_generation_invalid/,
    );
    await assert.rejects(
      () => repo.prepareMigrationOperation(input({ targetGeneration: 2.5 })),
      /migration_target_generation_invalid/,
    );
    await assert.rejects(
      () => repo.prepareMigrationOperation(input({ sourceRevision: '' })),
      /migration_source_revision_invalid/,
    );
    await assert.rejects(
      () => repo.prepareMigrationOperation(input({ counters: { ...counters, gamesCopied: -1 } })),
      /migration_counters_invalid/,
    );
    await assert.rejects(
      () => repo.prepareMigrationOperation(input({ counters: { gamesCopied: 1 } })),
      /migration_counters_invalid/,
    );
    await assert.rejects(
      () => repo.prepareMigrationOperation(input({ digests: { lastBatchSha256: 'short' } })),
      /migration_digests_invalid/,
    );
    await assert.rejects(
      () => repo.prepareMigrationOperation(input({ state: 'published' })),
      /migration_state_forbidden/,
    );
  });

  it('refuses a journal when the owner is unbound', async () => {
    const other = NodeOpeningsSqlDatabase.open(':memory:');
    const unbound = await createSqliteGameLibraryRepository(other);
    await assert.rejects(() => unbound.prepareMigrationOperation(input()), /owner_unbound/);
    await other.close();
  });

  it('enforces transitions, terminal states and optimistic concurrency', async () => {
    const op = await repo.prepareMigrationOperation(input());
    await assert.rejects(
      () => repo.updateMigrationOperation('op1', { state: 'published' }),
      /migration_state_forbidden:prepared->published/,
    );
    await assert.rejects(
      () => repo.updateMigrationOperation('op1', { counters: { ...counters, gamesCopied: 1.5 } }),
      /migration_counters_invalid/,
    );
    const copying = await repo.updateMigrationOperation('op1', {
      state: 'copying',
      counters: { ...counters, gamesCopied: 3 },
      expectedUpdatedAt: op.updatedAt,
    });
    assert.equal(copying?.state, 'copying');
    assert.ok((copying?.updatedAt ?? 0) > op.updatedAt);
    await assert.rejects(
      () =>
        repo.updateMigrationOperation('op1', {
          progressCursor: 'x',
          expectedUpdatedAt: op.updatedAt,
        }),
      /migration_operation_conflict/,
    );
    const stored = await repo.getMigrationOperation('op1');
    assert.equal(stored?.counters.gamesCopied, 3);

    await repo.updateMigrationOperation('op1', { state: 'validating' });
    await assert.rejects(repo.updateMigrationOperation('op1',{state:'published'}),/generation_publish_forbidden/);
    assert.equal((await repo.getMigrationOperation('op1'))?.state,'validating');
    await db.run("UPDATE migration_operations SET state='published' WHERE operation_id='op1'");
    const noop = await repo.updateMigrationOperation('op1', { state: 'published' });
    assert.equal(noop?.state, 'published');
    await assert.rejects(
      () => repo.updateMigrationOperation('op1', { progressCursor: 'late' }),
      /migration_terminal:published/,
    );
    await assert.rejects(
      () => repo.updateMigrationOperation('op1', { state: 'copying' }),
      /migration_terminal:published/,
    );
    assert.equal(await repo.updateMigrationOperation('missing', { state: 'copying' }), null);
  });

  it('hides and refuses journal entries of another owner', async () => {
    await repo.prepareMigrationOperation(input());
    await recordWorkspace(db, { version: 1, owner: 'guest', pending: null }, 'user_B', null);
    await assert.rejects(() => repo.ensureGeneration(), /owner_mismatch/);
    assert.equal(repo.isRetired(), true);
    await assert.rejects(() => repo.reattachToBoundOwner(), /generation_unbound/);
    await repo.ensureGeneration();
    assert.equal(await repo.getMigrationOperation('op1'), null);
    await assert.rejects(
      () => repo.updateMigrationOperation('op1', { state: 'copying' }),
      /owner_mismatch/,
    );
  });
});
