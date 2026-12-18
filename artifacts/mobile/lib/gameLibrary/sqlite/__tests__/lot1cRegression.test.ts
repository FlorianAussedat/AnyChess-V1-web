/**
 * Lot 1C: product addGames continues its own import.
 * Consumer admission stays closed while that journal is open.
 */
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { __setProductRehearsalRuntimeForTests } from '../isolatedRuntime.ts';
import { lab } from './lab02c.ts';
import { createPublishedStorageBundle } from '../../../storage/productStorageServices.ts';
import { applyRehearsalEdit } from '../rehearsalEdits.ts';
import { control } from '../recoveryBlobs.ts';
import { pixelVc2PreferenceFixtures } from '../rehearsalPreferenceKeys.ts';
import { synthGame } from './fixtures.ts';
import { setActiveGameLibraryStore } from '../../activeLibraryStore.ts';
import { clearProductRehearsalSession } from '../productRehearsalSession.ts';
import { GameLibraryStore } from '../../GameLibraryStore.ts';
import { prepareWorkspaceRestore, workspaceBackup } from '../workspaceRecovery.ts';
import { CLOUD_ACTIVE_USER_KEY } from '../../../cloud/syncableKeys.ts';
import { readControl, recordWorkspace } from '../../../openingsSqlite/workspaceControl.ts';
import type { OpeningsSqlDatabase } from '../../../openingsSqlite/OpeningsSqliteDatabase.ts';
import type { DurableImportGame } from '../importIdentity.ts';

afterEach(() => {
  __setProductRehearsalRuntimeForTests(null);
  clearProductRehearsalSession();
  setActiveGameLibraryStore(null);
});

async function published(n = 8) {
  __setProductRehearsalRuntimeForTests(true);
  const d = await lab(n);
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
  const store = await GameLibraryStore.forWorkspaceRehearsal(port);
  return { d, port, bundle, store };
}

async function closePublished(ctx: Awaited<ReturnType<typeof published>>) {
  ctx.bundle.invalidate();
  setActiveGameLibraryStore(null);
  clearProductRehearsalSession();
  if (ctx.d.db.usable) await ctx.d.db.close();
}

async function journal(db: OpeningsSqlDatabase, generation: string) {
  const row = await db.getFirst<{ value: string }>(
    'SELECT value FROM game_library_meta WHERE workspace_id=? AND generation=0 AND key=?',
    ['guest', 'import.journal.' + generation],
  );
  return row?.value ? (JSON.parse(row.value) as { digest: string; cursor: number; total: number }) : null;
}

async function importedCount(db: OpeningsSqlDatabase, generation: string, prefix: string) {
  return (
    (
      await db.getFirst<{ n: number }>(
        'SELECT COUNT(*) AS n FROM games WHERE workspace_id=? AND generation=? AND id GLOB ?',
        ['guest', Number(generation), prefix + '*'],
      )
    )?.n ?? 0
  );
}

async function seals(db: OpeningsSqlDatabase, generation: string) {
  return (
    (
      await db.getFirst<{ n: number }>(
        `SELECT COUNT(*) AS n FROM game_library_meta
         WHERE workspace_id='guest' AND generation=0 AND key GLOB ?`,
        ['mutation.' + generation + '.*'],
      )
    )?.n ?? 0
  );
}

function gamesOf(count: number, prefix: string) {
  return Array.from({ length: count }, (_, i) =>
    synthGame(100 + i, { id: prefix + i, folderId: 'child' }),
  );
}

async function assertStored(db: OpeningsSqlDatabase, generation: string, games: DurableImportGame[]) {
  for (const game of games) {
    const row = await db.getFirst<{
      folder: string | null;
      name: string | null;
      headers: string;
      moves: string;
      source_file_name: string | null;
      revision: number;
    }>(
      `SELECT folder_id AS folder, display_name AS name, headers_json AS headers, moves_json AS moves,
              source_file_name, revision
       FROM games WHERE workspace_id='guest' AND generation=? AND id=?`,
      [Number(generation), game.id],
    );
    const source = await db.getFirst<{ raw_pgn: string }>(
      'SELECT raw_pgn FROM game_sources WHERE workspace_id=? AND generation=? AND game_id=?',
      ['guest', Number(generation), game.id],
    );
    assert.equal(row?.folder, 'child');
    assert.equal(row?.name, game.displayName ?? null);
    assert.deepEqual(JSON.parse(row!.headers), game.headers);
    assert.equal(JSON.parse(row!.moves).length, game.moves.length);
    assert.equal(JSON.parse(row!.moves)[0].san, game.moves[0]!.san);
    assert.equal(row?.source_file_name, game.source.fileName ?? null);
    assert.equal(source?.raw_pgn, game.source.rawPgn ?? '');
    assert.equal(row?.revision, 1);
  }
}

async function cutImport(
  port: { db: OpeningsSqlDatabase },
  generation: string,
  prefix: string,
  when: 'before-batch' | 'after-batch',
) {
  const original = port.db.withTransaction.bind(port.db);
  let cut = false;
  port.db.withTransaction = async (fn) => {
    const open = await journal(port.db, generation);
    const imported = await importedCount(port.db, generation, prefix);
    if (!cut && open && when === 'before-batch' && imported === 0) {
      cut = true;
      throw new Error('cut_before_batch');
    }
    const result = await original(fn);
    const after = await importedCount(port.db, generation, prefix);
    if (!cut && when === 'after-batch' && after > 0) {
      cut = true;
      throw new Error('cut_after_batch');
    }
    return result;
  };
  return () => {
    port.db.withTransaction = original;
  };
}

for (const count of [2, 9, 17]) {
  test('product addGames imports ' + count + ' games and keeps stored rows after reopen', async () => {
    const ctx = await published();
    try {
      const generation = String(await control(ctx.d.db, 'guest', 'active_generation'));
      const games = gamesOf(count, 'prod-' + count + '-');
      await ctx.store.addGames(games);
      await ctx.d.reopen();
      assert.equal(await importedCount(ctx.d.db, generation, 'prod-' + count + '-'), count);
      assert.equal(await journal(ctx.d.db, generation), null);
      assert.equal(await seals(ctx.d.db, generation), 1);
      assert.equal(
        (
          await ctx.d.db.getFirst<{ value: string }>(
            'SELECT value FROM game_library_meta WHERE workspace_id=? AND generation=0 AND key=?',
            ['guest', 'mutation_revision.' + generation],
          )
        )?.value,
        '1',
      );
      await assertStored(ctx.d.db, generation, games);
      const resumed = await GameLibraryStore.forWorkspaceRehearsal(ctx.port);
      assert.equal(
        (await resumed.getGame(games[count - 1]!.id))?.displayName,
        games[count - 1]!.displayName,
      );
    } finally {
      await closePublished(ctx);
    }
  });
}

test('product import cut before and after a batch resumes the same digest', async () => {
  const ctx = await published();
  try {
    const generation = String(await control(ctx.d.db, 'guest', 'active_generation'));
    const games = gamesOf(9, 'cut-');
    const safety = await workspaceBackup(ctx.port);

    let restore = await cutImport(ctx.port, generation, 'cut-', 'before-batch');
    await assert.rejects(() => ctx.store.addGames(games), /cut_before_batch/);
    restore();
    assert.equal((await journal(ctx.d.db, generation))?.cursor, 0);
    assert.equal(await importedCount(ctx.d.db, generation, 'cut-'), 0);
    await assert.rejects(() => ctx.store.getGame('g0'), /import_pending/);
    await assert.rejects(() => ctx.store.renameGame('g0', 'Blocked'), /import_pending/);
    await assert.rejects(
      () => applyRehearsalEdit(ctx.port, { kind: 'move', id: 'g1', folderId: 'root' }, async () => {}),
      /import_pending/,
    );
    await assert.rejects(() => workspaceBackup(ctx.port), /import_pending/);
    await assert.rejects(
      () => prepareWorkspaceRestore(ctx.port, safety.fileText, safety),
      /import_pending/,
    );
    assert.equal(await control(ctx.d.db, 'guest', 'restore_intent'), undefined);
    await assert.rejects(() => GameLibraryStore.forWorkspaceRehearsal(ctx.port), /import_pending/);

    await ctx.d.reopen();
    await ctx.store.addGames(games);
    await ctx.d.reopen();
    assert.equal(await importedCount(ctx.d.db, generation, 'cut-'), 9);
    assert.equal(await journal(ctx.d.db, generation), null);
    assert.equal(await seals(ctx.d.db, generation), 1);
    await assertStored(ctx.d.db, generation, games);

    const later = gamesOf(9, 'after-');
    restore = await cutImport(ctx.port, generation, 'after-', 'after-batch');
    await assert.rejects(() => ctx.store.addGames(later), /cut_after_batch/);
    restore();
    assert.equal((await journal(ctx.d.db, generation))?.cursor, 8);
    assert.equal(await importedCount(ctx.d.db, generation, 'after-'), 8);
    await ctx.d.reopen();
    await ctx.store.addGames(later);
    await ctx.d.reopen();
    assert.equal(await importedCount(ctx.d.db, generation, 'after-'), 9);
    assert.equal(await journal(ctx.d.db, generation), null);
    assert.equal(await seals(ctx.d.db, generation), 2);
    await assertStored(ctx.d.db, generation, later);
  } finally {
    await closePublished(ctx);
  }
});

test('product resume refuses a different digest and keeps the journal', async () => {
  const ctx = await published();
  try {
    const generation = String(await control(ctx.d.db, 'guest', 'active_generation'));
    const games = gamesOf(9, 'digest-');
    const restore = await cutImport(ctx.port, generation, 'digest-', 'after-batch');
    await assert.rejects(() => ctx.store.addGames(games), /cut_after_batch/);
    restore();
    const changed = games.map((game, i) =>
      i === 0 ? { ...game, displayName: 'Other title' } : game,
    );
    await assert.rejects(() => ctx.store.addGames(changed), /import_conflict/);
    await ctx.d.reopen();
    assert.equal((await journal(ctx.d.db, generation))?.cursor, 8);
    assert.equal(await importedCount(ctx.d.db, generation, 'digest-'), 8);
    await ctx.store.addGames(games);
    await ctx.d.reopen();
    assert.equal(await journal(ctx.d.db, generation), null);
    assert.equal(
      (
        await ctx.d.db.getFirst<{ name: string }>(
          "SELECT display_name AS name FROM games WHERE id='digest-0'",
        )
      )?.name,
      games[0]!.displayName,
    );
    await assertStored(ctx.d.db, generation, games);
  } finally {
    await closePublished(ctx);
  }
});

test('product import refuses identity, epoch and generation changes without dropping the journal', async () => {
  const ctx = await published();
  try {
    const generation = String(await control(ctx.d.db, 'guest', 'active_generation'));
    const games = gamesOf(9, 'route-');
    const restore = await cutImport(ctx.port, generation, 'route-', 'after-batch');
    await assert.rejects(() => ctx.store.addGames(games), /cut_after_batch/);
    restore();

    await ctx.d.kv.inject(CLOUD_ACTIVE_USER_KEY, 'other');
    await assert.rejects(
      () => ctx.store.addGames(games),
      /owner_changed|stale_library|storage_live_owner_changed/,
    );
    await ctx.d.kv.inject(CLOUD_ACTIVE_USER_KEY, 'guest');
    assert.equal((await journal(ctx.d.db, generation))?.cursor, 8);

    const before = await readControl(ctx.d.db);
    await recordWorkspace(ctx.d.db, before, 'guest', null);
    await assert.rejects(
      () => ctx.store.addGames(games),
      /stale_library|owner_changed|backend_invalid/,
    );
    assert.equal((await journal(ctx.d.db, generation))?.cursor, 8);

    await ctx.d.db.run(
      "UPDATE game_library_meta SET value='999' WHERE workspace_id='guest' AND generation=0 AND key='active_generation'",
    );
    await assert.rejects(
      () => ctx.store.addGames(games),
      /backend_invalid|stale_library|consumer_suspended/,
    );
    assert.equal((await journal(ctx.d.db, generation))?.cursor, 8);
    assert.equal(await importedCount(ctx.d.db, generation, 'route-'), 8);
  } finally {
    await closePublished(ctx);
  }
});

test('product import refuses a view epoch change and resumes only the same digest', async () => {
  const ctx = await published();
  try {
    const generation = String(await control(ctx.d.db, 'guest', 'active_generation'));
    const games = gamesOf(9, 'view-');
    const original = ctx.port.db.withTransaction.bind(ctx.port.db);
    let bumped = false;
    ctx.port.db.withTransaction = async (fn) => {
      const result = await original(fn);
      if (!bumped && (await importedCount(ctx.port.db, generation, 'view-')) > 0) {
        bumped = true;
        ctx.store.discardCachedSnapshot();
      }
      return result;
    };
    await assert.rejects(() => ctx.store.addGames(games), /stale_library/);
    ctx.port.db.withTransaction = original;
    assert.equal((await journal(ctx.d.db, generation))?.cursor, 8);
    await ctx.d.reopen();
    await ctx.store.addGames(games);
    await ctx.d.reopen();
    assert.equal(await journal(ctx.d.db, generation), null);
    assert.equal(await importedCount(ctx.d.db, generation, 'view-'), 9);
    await assertStored(ctx.d.db, generation, games);
  } finally {
    await closePublished(ctx);
  }
});
