/**
 * Lot 1 atomicity: mutation, seal, sequence, import journal, and historical fixtures.
 * Cuts happen on the product rehearsal edit path. Assertions read durable SQL after reopen.
 */
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { __setProductRehearsalRuntimeForTests } from '../isolatedRuntime.ts';
import { lab, library } from './lab02c.ts';
import { createPublishedStorageBundle } from '../../../storage/productStorageServices.ts';
import { applyRehearsalEdit } from '../rehearsalEdits.ts';
import { publishedLibraryText } from '../liveLibraryProjection.ts';
import { control } from '../recoveryBlobs.ts';
import { pixelVc2PreferenceFixtures } from '../rehearsalPreferenceKeys.ts';
import { synthGame } from './fixtures.ts';
import { setActiveGameLibraryStore } from '../../activeLibraryStore.ts';
import { clearProductRehearsalSession, ensureProductRehearsalSession } from '../productRehearsalSession.ts';
import { NodeOpeningsSqlDatabase } from '../../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { GameLibraryStore } from '../../GameLibraryStore.ts';
import { resumeWorkspaceRestore } from '../workspaceRecovery.ts';
import { openLot0Fixture, type Lot0Revision } from './lot0FixtureOpen.ts';
import { followLabConnections } from './lot0Connections.ts';
import { setOpeningsSqliteForTests } from '../../../openingsSqlite/openingsDbSingleton.ts';
import type { OpeningsSqlDatabase } from '../../../openingsSqlite/OpeningsSqliteDatabase.ts';

afterEach(() => {
  __setProductRehearsalRuntimeForTests(null);
  clearProductRehearsalSession();
  setActiveGameLibraryStore(null);
  setOpeningsSqliteForTests(null);
});

async function published(n = 8, text?: string) {
  __setProductRehearsalRuntimeForTests(true);
  const d = await lab(n, text === undefined ? {} : { text });
  await d.run();
  d.kv.locked = false;
  for (const [key, value] of Object.entries(pixelVc2PreferenceFixtures())) {
    await d.kv.inject(key, value);
  }
  const port = {
    owner: 'guest' as const,
    kv: d.kv,
    get db() {
      return d.db;
    },
    reopen: () => d.reopen(),
  };
  const bundle = await createPublishedStorageBundle(port, 'rehearsal');
  return { d, port, bundle };
}

async function closePublished(ctx: Awaited<ReturnType<typeof published>>) {
  ctx.bundle.invalidate();
  setActiveGameLibraryStore(null);
  clearProductRehearsalSession();
  if (ctx.d.db.usable) await ctx.d.db.close();
}

async function seals(db: OpeningsSqlDatabase, generation: string) {
  const row = await db.getFirst<{ n: number }>(
    `SELECT COUNT(*) AS n FROM game_library_meta
     WHERE workspace_id='guest' AND generation=0 AND key GLOB ?`,
    ['mutation.' + generation + '.*'],
  );
  return row?.n ?? 0;
}

async function folderOf(db: OpeningsSqlDatabase, generation: string, id: string) {
  const row = await db.getFirst<{ folder: string | null }>(
    'SELECT folder_id AS folder FROM games WHERE workspace_id=? AND generation=? AND id=?',
    ['guest', Number(generation), id],
  );
  return row?.folder ?? null;
}

async function titleOf(db: OpeningsSqlDatabase, generation: string, id: string) {
  const row = await db.getFirst<{ name: string | null }>(
    'SELECT display_name AS name FROM games WHERE workspace_id=? AND generation=? AND id=?',
    ['guest', Number(generation), id],
  );
  return row?.name ?? null;
}

async function projection(db: OpeningsSqlDatabase, kv: Awaited<ReturnType<typeof published>>['d']['kv']) {
  return db.withTransaction((tx) => publishedLibraryText(tx, { owner: 'guest', kv }));
}

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

test('cut before a move commit keeps the old folder and a readable sealed projection', async () => {
  const ctx = await published();
  try {
    const generation = String(await control(ctx.d.db, 'guest', 'active_generation'));
    const beforeFolder = await folderOf(ctx.d.db, generation, 'g1');
    const beforeSeals = await seals(ctx.d.db, generation);
    const original = ctx.port.db.withTransaction.bind(ctx.port.db);
    ctx.port.db.withTransaction = async (fn) =>
      original(async (tx) => {
        const result = await fn(tx);
        if ((await folderOf(tx, generation, 'g1')) !== beforeFolder) {
          throw new Error('cut_before_commit');
        }
        return result;
      });
    await assert.rejects(
      () => applyRehearsalEdit(ctx.port, { kind: 'move', id: 'g1', folderId: 'root' }, async () => {}),
      /cut_before_commit/,
    );
    ctx.port.db.withTransaction = original;
    await ctx.d.reopen();
    assert.equal(await folderOf(ctx.d.db, generation, 'g1'), beforeFolder);
    assert.equal(await seals(ctx.d.db, generation), beforeSeals);
    const live = await projection(ctx.d.db, ctx.d.kv);
    assert.equal(live.source, 'sealed');
    assert.equal(JSON.parse(live.text).games.find((game: { id: string }) => game.id === 'g1')?.folderId, beforeFolder);
  } finally {
    await closePublished(ctx);
  }
});

test('committed move keeps the new folder, one seal, and historical folder extensions', async () => {
  const source = library(4);
  const text = JSON.stringify({
    ...source,
    folders: source.folders.map((folder) => ({ ...folder, extension: { keep: folder.id } })),
  });
  const ctx = await published(4, text);
  try {
    const generation = String(await control(ctx.d.db, 'guest', 'active_generation'));
    const before = await projection(ctx.d.db, ctx.d.kv);
    assert.equal(before.source, 'sealed');
    assert.deepEqual(JSON.parse(before.text).folders.find((folder: { id: string }) => folder.id === 'child')?.extension, {
      keep: 'child',
    });
    const writes = ctx.d.kv.writes;
    await applyRehearsalEdit(ctx.port, { kind: 'move', id: 'g1', folderId: 'root' }, async () => {});
    assert.equal(ctx.d.kv.writes, writes);
    await ctx.d.reopen();
    assert.equal(await folderOf(ctx.d.db, generation, 'g1'), 'root');
    assert.equal(await seals(ctx.d.db, generation), 1);
    const revision = await ctx.d.db.getFirst<{ value: string }>(
      "SELECT value FROM game_library_meta WHERE workspace_id='guest' AND generation=0 AND key='mutation_revision'",
    );
    assert.equal(revision?.value, '1');
    const live = await projection(ctx.d.db, ctx.d.kv);
    assert.equal(live.source, 'live');
    const doc = JSON.parse(live.text);
    assert.equal(doc.games.find((game: { id: string }) => game.id === 'g1')?.folderId, 'root');
    assert.deepEqual(doc.folders.find((folder: { id: string }) => folder.id === 'child')?.extension, { keep: 'child' });
    assert.deepEqual(doc.games.find((game: { id: string }) => game.id === 'g0')?.extra, { future: [1, 2] });
  } finally {
    await closePublished(ctx);
  }
});

test('sequence gap refuses the next seal and leaves the existing marker', async () => {
  const ctx = await published();
  try {
    const generation = String(await control(ctx.d.db, 'guest', 'active_generation'));
    await applyRehearsalEdit(ctx.port, { kind: 'move', id: 'g1', folderId: 'root' }, async () => {});
    await applyRehearsalEdit(ctx.port, { kind: 'move', id: 'g2', folderId: 'root' }, async () => {});
    await ctx.d.db.run(
      `DELETE FROM game_library_meta WHERE workspace_id='guest' AND generation=0 AND key=?`,
      ['mutation.' + generation + '.2'],
    );
    const marker = 'lot1-marker-3';
    await ctx.d.db.run(
      `INSERT INTO game_library_meta(workspace_id,generation,key,value) VALUES('guest',0,?,?)`,
      ['mutation.' + generation + '.3', marker],
    );
    const beforeFolder = await folderOf(ctx.d.db, generation, 'g3');
    await assert.rejects(
      () => applyRehearsalEdit(ctx.port, { kind: 'move', id: 'g3', folderId: 'root' }, async () => {}),
      /mutation_sequence_gap/,
    );
    await ctx.d.reopen();
    const kept = await ctx.d.db.getFirst<{ value: string }>(
      `SELECT value FROM game_library_meta WHERE workspace_id='guest' AND generation=0 AND key=?`,
      ['mutation.' + generation + '.3'],
    );
    assert.equal(kept?.value, marker);
    assert.equal(await folderOf(ctx.d.db, generation, 'g3'), beforeFolder);
    await assert.rejects(() => projection(ctx.d.db, ctx.d.kv), /mutation_sequence_gap/);
  } finally {
    await closePublished(ctx);
  }
});

test('interrupted multi-game add keeps a journaled prefix and resumes without duplicates', async () => {
  const ctx = await published();
  try {
    const generation = String(await control(ctx.d.db, 'guest', 'active_generation'));
    const games = Array.from({ length: 9 }, (_, i) =>
      synthGame(40 + i, { id: 'lot1-' + i, folderId: 'child' }),
    );
    const original = ctx.port.db.withTransaction.bind(ctx.port.db);
    let committedBatches = 0;
    ctx.port.db.withTransaction = async (fn) => {
      if (committedBatches >= 1) throw new Error('cut_import_after_first_batch');
      const before = await ctx.port.db.getFirst<{ n: number }>(
        'SELECT COUNT(*) AS n FROM games WHERE workspace_id=? AND generation=?',
        ['guest', Number(generation)],
      );
      const result = await original(fn);
      const after = await ctx.port.db.getFirst<{ n: number }>(
        'SELECT COUNT(*) AS n FROM games WHERE workspace_id=? AND generation=?',
        ['guest', Number(generation)],
      );
      if ((after?.n ?? 0) > (before?.n ?? 0)) committedBatches += 1;
      return result;
    };
    await assert.rejects(
      () => applyRehearsalEdit(ctx.port, { kind: 'add', games }, async () => {}),
      /cut_import_after_first_batch/,
    );
    ctx.port.db.withTransaction = original;
    await ctx.d.reopen();
    const prefix = await ctx.d.db.getFirst<{ n: number }>(
      'SELECT COUNT(*) AS n FROM games WHERE workspace_id=? AND generation=? AND id GLOB ?',
      ['guest', Number(generation), 'lot1-*'],
    );
    assert.equal(prefix?.n, 8);
    assert.equal(await seals(ctx.d.db, generation), 0);
    const journal = await ctx.d.db.getFirst<{ value: string }>(
      'SELECT value FROM game_library_meta WHERE workspace_id=? AND generation=0 AND key=?',
      ['guest', 'import.journal.' + generation],
    );
    assert.ok(journal?.value);
    const parsed = JSON.parse(journal.value) as { digest: string; cursor: number; total: number };
    assert.equal(parsed.cursor, 8);
    assert.equal(parsed.total, 9);
    await assert.rejects(() => projection(ctx.d.db, ctx.d.kv), /import_pending/);

    const other = games.map((game, i) => (i === 0 ? { ...game, displayName: 'other' } : game));
    await assert.rejects(
      () => applyRehearsalEdit(ctx.port, { kind: 'add', games: other }, async () => {}),
      /import_conflict/,
    );
    assert.equal(
      (
        await ctx.d.db.getFirst<{ n: number }>(
          'SELECT COUNT(*) AS n FROM games WHERE workspace_id=? AND generation=? AND id GLOB ?',
          ['guest', Number(generation), 'lot1-*'],
        )
      )?.n,
      8,
    );

    await applyRehearsalEdit(ctx.port, { kind: 'add', games }, async () => {});
    await ctx.d.reopen();
    const done = await ctx.d.db.getFirst<{ n: number }>(
      'SELECT COUNT(*) AS n FROM games WHERE workspace_id=? AND generation=? AND id GLOB ?',
      ['guest', Number(generation), 'lot1-*'],
    );
    assert.equal(done?.n, 9);
    assert.equal(await seals(ctx.d.db, generation), 1);
    assert.equal(
      await ctx.d.db.getFirst(
        'SELECT value FROM game_library_meta WHERE workspace_id=? AND generation=0 AND key=?',
        ['guest', 'import.journal.' + generation],
      ),
      null,
    );
    const live = await projection(ctx.d.db, ctx.d.kv);
    assert.equal(live.source, 'live');
    const ids = new Set(JSON.parse(live.text).games.map((game: { id: string }) => game.id));
    for (const game of games) assert.equal(ids.has(game.id), true);

    await applyRehearsalEdit(ctx.port, { kind: 'add', games }, async () => {});
    assert.equal(
      (
        await ctx.d.db.getFirst<{ n: number }>(
          'SELECT COUNT(*) AS n FROM games WHERE workspace_id=? AND generation=? AND id GLOB ?',
          ['guest', Number(generation), 'lot1-*'],
        )
      )?.n,
      9,
    );
    assert.equal(await seals(ctx.d.db, generation), 1);
  } finally {
    await closePublished(ctx);
  }
});

test('disk error during a move rolls back the folder and the seal', async () => {
  const ctx = await published();
  try {
    const generation = String(await control(ctx.d.db, 'guest', 'active_generation'));
    const beforeFolder = await folderOf(ctx.d.db, generation, 'g1');
    const original = ctx.port.db.withTransaction.bind(ctx.port.db);
    ctx.port.db.withTransaction = async (fn) =>
      original(async (tx) => {
        const run = tx.run.bind(tx);
        tx.run = async (sql, params) => {
          if (sql.includes('UPDATE games') && sql.includes('folder_id')) throw new Error('SQLITE_FULL');
          return run(sql, params);
        };
        return fn(tx);
      });
    await assert.rejects(
      () => applyRehearsalEdit(ctx.port, { kind: 'move', id: 'g1', folderId: 'root' }, async () => {}),
      /SQLITE_FULL/,
    );
    ctx.port.db.withTransaction = original;
    await ctx.d.reopen();
    assert.equal(await folderOf(ctx.d.db, generation, 'g1'), beforeFolder);
    assert.equal(await seals(ctx.d.db, generation), 0);
    assert.equal((await projection(ctx.d.db, ctx.d.kv)).source, 'sealed');
  } finally {
    await closePublished(ctx);
  }
});

test('concurrent reader sees a complete old or complete new move', async () => {
  const ctx = await published();
  const reader = NodeOpeningsSqlDatabase.open(ctx.d.path);
  try {
    const generation = String(await control(ctx.d.db, 'guest', 'active_generation'));
    await reader.exec('PRAGMA busy_timeout=5000');
    const observe = () =>
      reader.getFirst<{ folder: string | null; seals: number }>(
        `SELECT g.folder_id AS folder,
                (SELECT COUNT(*) FROM game_library_meta
                 WHERE workspace_id='guest' AND generation=0 AND key GLOB ?) AS seals
         FROM games g
         WHERE g.workspace_id='guest' AND g.generation=? AND g.id='g1'`,
        ['mutation.' + generation + '.*', Number(generation)],
      );
    const before = await observe();
    assert.equal(before?.folder, 'child');
    assert.equal(before?.seals, 0);
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let entered!: () => void;
    const ready = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const original = ctx.port.db.withTransaction.bind(ctx.port.db);
    ctx.port.db.withTransaction = async (fn) =>
      original(async (tx) => {
        const result = await fn(tx);
        if ((await folderOf(tx, generation, 'g1')) === 'root') {
          entered();
          await held;
        }
        return result;
      });
    const moving = applyRehearsalEdit(ctx.port, { kind: 'move', id: 'g1', folderId: 'root' }, async () => {});
    await ready;
    const reading = observe();
    release();
    await moving;
    ctx.port.db.withTransaction = original;
    const seen = await reading;
    if (seen?.folder === 'child') assert.equal(seen.seals, 0);
    else {
      assert.equal(seen?.folder, 'root');
      assert.equal(seen?.seals, 1);
    }
    const after = await observe();
    assert.equal(after?.folder, 'root');
    assert.equal(after?.seals, 1);
  } finally {
    if (reader.usable) await reader.close();
    await closePublished(ctx);
  }
});

test('rename stays atomic with its title seal', async () => {
  const ctx = await published();
  try {
    const generation = String(await control(ctx.d.db, 'guest', 'active_generation'));
    const before = await titleOf(ctx.d.db, generation, 'g0');
    const store = await GameLibraryStore.forWorkspaceRehearsal(ctx.port);
    const original = ctx.port.db.withTransaction.bind(ctx.port.db);
    ctx.port.db.withTransaction = async (fn) =>
      original(async (tx) => {
        const result = await fn(tx);
        if ((await titleOf(tx, generation, 'g0')) !== before) throw new Error('cut_rename_before_commit');
        return result;
      });
    await assert.rejects(() => store.renameGame('g0', 'Lot1-Cut'), /cut_rename_before_commit/);
    ctx.port.db.withTransaction = original;
    await ctx.d.reopen();
    assert.equal(await titleOf(ctx.d.db, generation, 'g0'), before);
    const titleSeal = await ctx.d.db.getFirst(
      'SELECT value FROM game_library_meta WHERE workspace_id=? AND generation=0 AND key=?',
      ['guest', 'title.' + generation + '.g0'],
    );
    assert.equal(titleSeal, null);

    const again = await GameLibraryStore.forWorkspaceRehearsal({ ...ctx.port, db: ctx.d.db });
    await again.renameGame('g0', 'Lot1-Renamed');
    await ctx.d.reopen();
    assert.equal(await titleOf(ctx.d.db, generation, 'g0'), 'Lot1-Renamed');
    assert.ok(
      await ctx.d.db.getFirst(
        'SELECT value FROM game_library_meta WHERE workspace_id=? AND generation=0 AND key=?',
        ['guest', 'title.' + generation + '.g0'],
      ),
    );
    assert.equal(await seals(ctx.d.db, generation), 0);
  } finally {
    await closePublished(ctx);
  }
});

test('structural edits commit with their seal and roll back together', async () => {
  const ctx = await published();
  try {
    const generation = String(await control(ctx.d.db, 'guest', 'active_generation'));
    const edits = [
      {
        name: 'annotate',
        edit: {
          kind: 'annotate' as const,
          id: 'g2',
          annotations: [{ kind: 'board', updatedAt: 3, payload: { comment: 'lot1' } }],
        },
        changed: async (db: OpeningsSqlDatabase) => {
          const row = await db.getFirst<{ payload: string }>(
            'SELECT payload_json AS payload FROM game_annotations WHERE workspace_id=? AND generation=? AND game_id=?',
            ['guest', Number(generation), 'g2'],
          );
          return Boolean(row?.payload?.includes('lot1'));
        },
      },
      {
        name: 'createFolder',
        edit: { kind: 'createFolder' as const, name: 'Lot1', parentId: null },
        changed: async (db: OpeningsSqlDatabase) =>
          Boolean(
            await db.getFirst(
              'SELECT id FROM game_folders WHERE workspace_id=? AND generation=? AND name=?',
              ['guest', Number(generation), 'Lot1'],
            ),
          ),
      },
      {
        name: 'delete',
        edit: { kind: 'delete' as const, id: 'g4' },
        changed: async (db: OpeningsSqlDatabase) =>
          !(await db.getFirst(
            'SELECT id FROM games WHERE workspace_id=? AND generation=? AND id=?',
            ['guest', Number(generation), 'g4'],
          )),
      },
    ];
    for (const item of edits) {
      const original = ctx.port.db.withTransaction.bind(ctx.port.db);
      ctx.port.db.withTransaction = async (fn) =>
        original(async (tx) => {
          const result = await fn(tx);
          if (await item.changed(tx)) throw new Error('cut_' + item.name);
          return result;
        });
      await assert.rejects(() => applyRehearsalEdit(ctx.port, item.edit, async () => {}), new RegExp('cut_' + item.name));
      ctx.port.db.withTransaction = original;
      await ctx.d.reopen();
      assert.equal(await item.changed(ctx.d.db), false, item.name);
      assert.equal(await seals(ctx.d.db, generation), 0, item.name);
    }

    await applyRehearsalEdit(
      ctx.port,
      {
        kind: 'annotate',
        id: 'g2',
        annotations: [{ kind: 'board', updatedAt: 3, payload: { comment: 'lot1' } }],
      },
      async () => {},
    );
    const created = await applyRehearsalEdit(
      ctx.port,
      { kind: 'createFolder', name: 'Lot1', parentId: null },
      async () => {},
    );
    await applyRehearsalEdit(ctx.port, { kind: 'renameFolder', id: created.id, name: 'Lot1b' }, async () => {});
    await applyRehearsalEdit(ctx.port, { kind: 'move', id: 'g5', folderId: created.id }, async () => {});
    await applyRehearsalEdit(ctx.port, { kind: 'unfiled' }, async () => {});
    await applyRehearsalEdit(ctx.port, { kind: 'deleteFolder', id: created.id, contents: false }, async () => {});
    assert.equal(await folderOf(ctx.d.db, generation, 'g5') !== 'child', true);
    const folder = await applyRehearsalEdit(
      ctx.port,
      { kind: 'createFolder', name: 'Lot1c', parentId: null },
      async () => {},
    );
    await applyRehearsalEdit(ctx.port, { kind: 'move', id: 'g6', folderId: folder.id }, async () => {});
    await applyRehearsalEdit(ctx.port, { kind: 'deleteFolder', id: folder.id, contents: true }, async () => {});
    assert.equal(
      await ctx.d.db.getFirst(
        'SELECT id FROM games WHERE workspace_id=? AND generation=? AND id=?',
        ['guest', Number(generation), 'g6'],
      ),
      null,
    );
    await applyRehearsalEdit(ctx.port, { kind: 'delete', id: 'g4' }, async () => {});
    await ctx.d.reopen();
    assert.ok((await seals(ctx.d.db, generation)) >= 7);
    assert.equal((await projection(ctx.d.db, ctx.d.kv)).source, 'live');
    await assert.rejects(
      () => applyRehearsalEdit(ctx.port, { kind: 'rename' } as never, async () => {}),
      /unknown_edit/,
    );
    assert.ok((await seals(ctx.d.db, generation)) >= 7);
  } finally {
    await closePublished(ctx);
  }
});

async function mutatePublishedFixture(revision: Lot0Revision, resume: boolean) {
  __setProductRehearsalRuntimeForTests(true);
  const fixture = await openLot0Fixture(revision);
  try {
    followLabConnections(fixture.d);
    if (resume) {
      const resumed = await resumeWorkspaceRestore(fixture.port);
      assert.equal(resumed.verified, true);
      assert.equal(resumed.generation, 8);
    }
    const generation = String(await control(fixture.d.db, 'guest', 'active_generation'));
    assert.equal(generation, '8');
    const beforeTitle = await titleOf(fixture.d.db, generation, 'g0');
    const beforeFolder = await folderOf(fixture.d.db, generation, 'g1');
    const gamesBefore = await fixture.d.db.getFirst<{ n: number }>(
      'SELECT COUNT(*) AS n FROM games WHERE workspace_id=? AND generation=8',
    );
    let refused: string | null = null;
    try {
      const session = await ensureProductRehearsalSession({
        kv: fixture.kv,
        openDb: async () => fixture.d.db,
        reopen: () => fixture.d.reopen(),
      });
      assert.equal(session.attached, true);
      const store = await GameLibraryStore.forWorkspaceRehearsal({
        ...fixture.port,
        db: fixture.d.db,
        kv: fixture.kv,
      });
      await store.moveGame('g1', 'root');
    } catch (error) {
      refused = message(error);
    }
    await fixture.d.reopen();
    const gamesAfter = await fixture.d.db.getFirst<{ n: number }>(
      'SELECT COUNT(*) AS n FROM games WHERE workspace_id=? AND generation=8',
    );
    assert.equal(gamesAfter?.n, gamesBefore?.n);
    assert.equal(await titleOf(fixture.d.db, '8', 'g0'), beforeTitle);
    if (refused) {
      assert.equal(await folderOf(fixture.d.db, '8', 'g1'), beforeFolder);
      assert.equal(await seals(fixture.d.db, '8'), 0);
      return { revision, refused, moved: false };
    }
    assert.equal(await folderOf(fixture.d.db, '8', 'g1'), 'root');
    assert.equal(await seals(fixture.d.db, '8'), 1);
    const live = await fixture.d.db.withTransaction((tx) =>
      publishedLibraryText(tx, { owner: 'guest', kv: fixture.kv }),
    );
    assert.equal(live.source, 'live');
    assert.equal(JSON.parse(live.text).games.find((game: { id: string }) => game.id === 'g1')?.folderId, 'root');
    return { revision, refused: null, moved: true };
  } finally {
    await fixture.close();
  }
}

test('vc10 published fixture keeps its rows through a published move or a refusal', async () => {
  const result = await mutatePublishedFixture('vc10', false);
  assert.equal(result.revision, 'vc10');
  console.log('lot1 vc10 published', JSON.stringify(result));
  if (!result.moved) assert.ok(result.refused);
});

test('vc10 sealed fixture resumes, then a move stays durable across reopen', async () => {
  const result = await mutatePublishedFixture('vc10-sealed', true);
  assert.equal(result.moved, true);
  assert.equal(result.refused, null);
});

test('vc11 fixture resumes from cursor 500, then a move stays durable across reopen', async () => {
  const result = await mutatePublishedFixture('vc11', true);
  assert.equal(result.moved, true);
  assert.equal(result.refused, null);
});
