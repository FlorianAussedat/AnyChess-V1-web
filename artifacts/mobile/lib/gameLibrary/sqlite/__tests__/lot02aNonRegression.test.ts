/**
 * Replays critical lot 02A schema/startup invariants after 02B schema extension.
 */
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { MemoryOpeningsSqlDatabase } from '../../../openingsSqlite/MemoryOpeningsSqlDatabase.ts';
import { NodeOpeningsSqlDatabase } from '../../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import {
  ensureOpeningsSchema,
  replaceRepertoireSnapshot,
  loadRepertoireSnapshot,
} from '../../../openingsSqlite/openingsCorpus.ts';
import { emptyRepertoireStore } from '../../../repertoire/storage/types.ts';
import { createSqliteGameLibraryRepository } from '../createSqliteGameLibrary.ts';
import { recordWorkspace } from '../../../openingsSqlite/workspaceControl.ts';
import { OPENINGS_ENGINE_META_KEY, OPENINGS_ENGINE_META_VALUE } from '../../../openingsSqlite/schema.ts';
import { synthGame } from './fixtures.ts';

describe('lot 02A non-regression with library tables', () => {
  let nodeDb: NodeOpeningsSqlDatabase;

  beforeEach(() => {
    nodeDb = NodeOpeningsSqlDatabase.open(':memory:');
  });

  afterEach(async () => {
    await nodeDb.close();
  });

  it('keeps openings schema check on user_version 0 / engine sqlite_v1', async () => {
    await ensureOpeningsSchema(nodeDb);
    await createSqliteGameLibraryRepository(nodeDb);
    const version = await nodeDb.getFirst<{ user_version: number }>('PRAGMA user_version');
    assert.equal(version?.user_version, 0);
    const engine = await nodeDb.getFirst<{ value: string }>(
      'SELECT value FROM meta WHERE key = ?',
      [OPENINGS_ENGINE_META_KEY],
    );
    assert.equal(engine?.value, OPENINGS_ENGINE_META_VALUE);
    // Re-run openings ensure — must still accept extra game_* tables.
    await ensureOpeningsSchema(nodeDb);
  });

  it('refuses future PRAGMA user_version (02A invariant)', async () => {
    await ensureOpeningsSchema(nodeDb);
    await nodeDb.exec('PRAGMA user_version = 2');
    await assert.rejects(() => ensureOpeningsSchema(nodeDb), /sqlite_unknown_version/);
  });

  it('preserves repertoire snapshot alongside game library rows', async () => {
    const repo = await createSqliteGameLibraryRepository(nodeDb);
    await recordWorkspace(nodeDb, null, 'guest', null);
    await repo.ensureGeneration();
    await repo.createGame(synthGame(1));
    const snap = emptyRepertoireStore();
    const now = new Date().toISOString();
    snap.folders.push({
      id: 'f1',
      name: 'White',
      parentId: null,
      side: 'white',
      enabled: true,
      sortIndex: 0,
      createdAt: now,
      updatedAt: now,
    });
    snap.files.push({
      id: 'p1',
      folderId: 'f1',
      filename: 'a.pgn',
      displayName: 'A',
      importedAt: now,
      enabled: true,
      sortIndex: 0,
      pgnText: '1. e4 e5 *',
      summary: {
        gameCount: 1,
        positionCount: 2,
        branchCount: 1,
        parseSucceeded: true,
        errors: [],
        warnings: [],
      },
    });
    await replaceRepertoireSnapshot(nodeDb, snap);
    const loaded = await loadRepertoireSnapshot(nodeDb);
    assert.equal(loaded.files.length, 1);
    assert.equal(loaded.files[0]?.pgnText, '1. e4 e5 *');
    assert.equal((await repo.count()).games, 1);
  });

  it('memory openings adapter still bootstraps (02A path)', async () => {
    const mem = new MemoryOpeningsSqlDatabase();
    await ensureOpeningsSchema(mem);
    await ensureOpeningsSchema(mem);
    await mem.close();
  });
});
