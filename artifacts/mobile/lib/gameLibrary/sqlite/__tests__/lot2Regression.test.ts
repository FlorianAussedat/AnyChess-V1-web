/**
 * Lot 2: session continuity, restart resume, and durable import abandonment.
 */
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { __setProductRehearsalRuntimeForTests } from '../isolatedRuntime.ts';
import { lab } from './lab02c.ts';
import { createPublishedStorageBundle } from '../../../storage/productStorageServices.ts';
import { control } from '../recoveryBlobs.ts';
import { pixelVc2PreferenceFixtures } from '../rehearsalPreferenceKeys.ts';
import { synthGame } from './fixtures.ts';
import { setActiveGameLibraryStore } from '../../activeLibraryStore.ts';
import { clearProductRehearsalSession } from '../productRehearsalSession.ts';
import { GameLibraryStore } from '../../GameLibraryStore.ts';
import {
  prepareWorkspaceRestore,
  resumeWorkspaceRestore,
  workspaceBackup,
} from '../workspaceRecovery.ts';
import { readControl, recordWorkspace } from '../../../openingsSqlite/workspaceControl.ts';
import { abandonInterruptedImport, importAbandonedKey } from '../importRecovery.ts';
import { importDigest } from '../importIdentity.ts';
import type { OpeningsSqlDatabase } from '../../../openingsSqlite/OpeningsSqliteDatabase.ts';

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
  return row?.value ? JSON.parse(row.value) : null;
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

function gamesOf(count: number, prefix: string) {
  return Array.from({ length: count }, (_, i) =>
    synthGame(100 + i, { id: prefix + i, folderId: 'child' }),
  );
}

async function cutAfterFirstBatch(port: { db: OpeningsSqlDatabase }, generation: string, prefix: string) {
  const original = port.db.withTransaction.bind(port.db);
  let cut = false;
  port.db.withTransaction = async (fn) => {
    const result = await original(fn);
    if (!cut && (await importedCount(port.db, generation, prefix)) > 0) {
      cut = true;
      throw new Error('cut_after_batch');
    }
    return result;
  };
  return () => {
    port.db.withTransaction = original;
  };
}

test('an old store cannot mutate the library after restore publishes a new generation', async () => {
  const ctx = await published();
  try {
    const before = String(await control(ctx.d.db, 'guest', 'active_generation'));
    const target = await workspaceBackup(ctx.port);
    await ctx.store.renameGame('g0', 'Before-Restore');
    const safety = await workspaceBackup(ctx.port);
    ctx.bundle.invalidate();
    setActiveGameLibraryStore(null);
    await prepareWorkspaceRestore(ctx.port, target.fileText, safety);
    const resumed = await resumeWorkspaceRestore(ctx.port);
    assert.equal(resumed.verified, true);
    const after = String(await control(ctx.d.db, 'guest', 'active_generation'));
    assert.notEqual(after, before);
    const folderBefore = (
      await ctx.d.db.getFirst<{ n: number }>(
        "SELECT COUNT(*) AS n FROM game_folders WHERE workspace_id='guest' AND generation=? AND name='Stale-Folder'",
        [Number(after)],
      )
    )?.n;
    await assert.rejects(() => ctx.store.moveGame('g1', 'root'), /stale_library|sqlite_handle_expired/);
    await assert.rejects(() => ctx.store.createFolder('Stale-Folder'), /stale_library|sqlite_handle_expired/);
    const folderAfter = (
      await ctx.d.db.getFirst<{ n: number }>(
        "SELECT COUNT(*) AS n FROM game_folders WHERE workspace_id='guest' AND generation=? AND name='Stale-Folder'",
        [Number(after)],
      )
    )?.n;
    const moved = (
      await ctx.d.db.getFirst<{ folder: string }>(
        'SELECT folder_id AS folder FROM games WHERE id=? AND generation=?',
        ['g1', Number(after)],
      )
    )?.folder;
    assert.equal(folderAfter, folderBefore);
    assert.equal(moved, 'child');
    const fresh = await GameLibraryStore.forWorkspaceRehearsal(ctx.port);
    await fresh.createFolder('Fresh-Folder');
    assert.equal(
      (
        await ctx.d.db.getFirst<{ n: number }>(
          "SELECT COUNT(*) AS n FROM game_folders WHERE workspace_id='guest' AND generation=? AND name='Fresh-Folder'",
          [Number(after)],
        )
      )?.n,
      1,
    );
  } finally {
    await closePublished(ctx);
  }
});

test('an old store cannot adopt a later workspace epoch', async () => {
  const ctx = await published();
  try {
    const generation = String(await control(ctx.d.db, 'guest', 'active_generation'));
    const before = await readControl(ctx.d.db);
    await recordWorkspace(ctx.d.db, before, 'guest', null);
    await assert.rejects(() => ctx.store.moveGame('g1', 'root'), /stale_library/);
    assert.equal(
      (
        await ctx.d.db.getFirst<{ folder: string }>(
          'SELECT folder_id AS folder FROM games WHERE id=? AND generation=?',
          ['g1', Number(generation)],
        )
      )?.folder,
      'child',
    );
  } finally {
    await closePublished(ctx);
  }
});

test('restart resumes the same digest and refuses a different digest', async () => {
  const ctx = await published();
  try {
    const generation = String(await control(ctx.d.db, 'guest', 'active_generation'));
    const games = gamesOf(9, 'boot-');
    const restore = await cutAfterFirstBatch(ctx.port, generation, 'boot-');
    await assert.rejects(() => ctx.store.addGames(games), /cut_after_batch/);
    restore();
    assert.equal((await journal(ctx.d.db, generation))?.cursor, 8);
    await ctx.d.reopen();
    await assert.rejects(() => GameLibraryStore.forWorkspaceRehearsal(ctx.port), /import_pending/);
    await assert.rejects(() => ctx.store.getGame('g0'), /import_pending|sqlite_handle_expired/);
    const resume = await GameLibraryStore.forImportResume(ctx.port);
    await assert.rejects(() => resume.getGame('g0'), /consumer_suspended/);
    const changed = games.map((game, i) => (i === 0 ? { ...game, displayName: 'Other title' } : game));
    await assert.rejects(() => resume.addGames(changed), /import_conflict/);
    assert.equal((await journal(ctx.d.db, generation))?.cursor, 8);
    await resume.addGames(games);
    await ctx.d.reopen();
    assert.equal(await journal(ctx.d.db, generation), null);
    assert.equal(await importedCount(ctx.d.db, generation, 'boot-'), 9);
    const opened = await GameLibraryStore.forWorkspaceRehearsal(ctx.port);
    assert.equal((await opened.getGame('boot-8'))?.id, 'boot-8');
  } finally {
    await closePublished(ctx);
  }
});

test('abandonment keeps imported rows and the journaled intention, then reopens admission', async () => {
  const ctx = await published();
  try {
    const generation = String(await control(ctx.d.db, 'guest', 'active_generation'));
    const games = gamesOf(9, 'drop-');
    const restore = await cutAfterFirstBatch(ctx.port, generation, 'drop-');
    await assert.rejects(() => ctx.store.addGames(games), /cut_after_batch/);
    restore();
    const open = await journal(ctx.d.db, generation);
    assert.equal(open?.cursor, 8);
    await assert.rejects(() => abandonInterruptedImport(ctx.port, '0'.repeat(64)), /import_conflict/);
    assert.equal((await journal(ctx.d.db, generation))?.cursor, 8);
    await assert.rejects(() => ctx.store.getGame('g0'), /import_pending/);
    const folders = games.map((game) => game.folderId ?? null);
    const digest = await importDigest(games, folders);
    assert.equal(open.digest, digest);
    await abandonInterruptedImport(ctx.port, digest);
    await ctx.d.reopen();
    assert.equal(await journal(ctx.d.db, generation), null);
    assert.equal(await importedCount(ctx.d.db, generation, 'drop-'), 8);
    const kept = await ctx.d.db.getFirst<{ value: string }>(
      'SELECT value FROM game_library_meta WHERE workspace_id=? AND generation=0 AND key=?',
      ['guest', importAbandonedKey(generation, digest)],
    );
    const intention = JSON.parse(kept!.value);
    assert.equal(intention.digest, digest);
    assert.equal(intention.cursor, 8);
    assert.deepEqual(intention.ids, games.map((game) => game.id));
    assert.equal(intention.abandoned, true);
    const seals = await ctx.d.db.getFirst<{ n: number }>(
      `SELECT COUNT(*) AS n FROM game_library_meta
       WHERE workspace_id='guest' AND generation=0 AND key GLOB ?`,
      ['mutation.' + generation + '.*'],
    );
    assert.equal(seals?.n ?? 0, 0);
    const opened = await GameLibraryStore.forWorkspaceRehearsal(ctx.port);
    assert.equal((await opened.getGame('drop-0'))?.id, 'drop-0');
    assert.equal(await opened.getGame('drop-8'), null);
    await assert.rejects(() => opened.addGames(games), /import_conflict/);
    assert.equal(await importedCount(ctx.d.db, generation, 'drop-'), 8);
  } finally {
    await closePublished(ctx);
  }
});

test('a failed abandonment leaves the journal and keeps admission closed', async () => {
  const ctx = await published();
  try {
    const generation = String(await control(ctx.d.db, 'guest', 'active_generation'));
    const games = gamesOf(9, 'hold-');
    const restore = await cutAfterFirstBatch(ctx.port, generation, 'hold-');
    await assert.rejects(() => ctx.store.addGames(games), /cut_after_batch/);
    restore();
    const digest = (await journal(ctx.d.db, generation)).digest as string;
    const original = ctx.port.db.withTransaction.bind(ctx.port.db);
    ctx.port.db.withTransaction = async (fn) =>
      original(async (tx) => {
        const run = tx.run.bind(tx);
        tx.run = async (sql, params) => {
          if (String(sql).startsWith('DELETE FROM game_library_meta')) throw new Error('abandon_cut');
          return run(sql, params);
        };
        return fn(tx);
      });
    await assert.rejects(() => abandonInterruptedImport(ctx.port, digest), /abandon_cut/);
    ctx.port.db.withTransaction = original;
    await ctx.d.reopen();
    assert.equal((await journal(ctx.d.db, generation))?.cursor, 8);
    assert.equal(
      await ctx.d.db.getFirst(
        'SELECT value FROM game_library_meta WHERE workspace_id=? AND generation=0 AND key=?',
        ['guest', importAbandonedKey(generation, digest)],
      ),
      null,
    );
    await assert.rejects(() => GameLibraryStore.forWorkspaceRehearsal(ctx.port), /import_pending/);
    assert.equal(await importedCount(ctx.d.db, generation, 'hold-'), 8);
  } finally {
    await closePublished(ctx);
  }
});
