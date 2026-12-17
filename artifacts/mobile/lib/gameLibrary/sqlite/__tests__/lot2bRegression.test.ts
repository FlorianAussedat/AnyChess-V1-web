/**
 * Restart recovery: durable import payload and session report while admission stays closed.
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
import {
  clearProductRehearsalSession,
  ensureProductRehearsalSession,
  getProductRehearsalPort,
} from '../productRehearsalSession.ts';
import { GameLibraryStore } from '../../GameLibraryStore.ts';
import { abandonInterruptedImport, importAbandonedKey, resumeInterruptedImport } from '../importRecovery.ts';
import { importPayloadKey } from '../importAdmission.ts';
import type { OpeningsSqlDatabase } from '../../../openingsSqlite/OpeningsSqliteDatabase.ts';

afterEach(() => {
  __setProductRehearsalRuntimeForTests(null);
  clearProductRehearsalSession();
  setActiveGameLibraryStore(null);
});

async function published() {
  __setProductRehearsalRuntimeForTests(true);
  const d = await lab(8);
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

function gamesOf(prefix: string) {
  return Array.from({ length: 9 }, (_, i) =>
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

async function restart(ctx: Awaited<ReturnType<typeof published>>) {
  ctx.bundle.invalidate();
  setActiveGameLibraryStore(null);
  clearProductRehearsalSession();
  await ctx.d.reopen();
  return ensureProductRehearsalSession({
    kv: ctx.d.kv,
    openDb: async () => ctx.d.db,
    reopen: () => ctx.d.reopen(),
  });
}

test('restart reports the pending import and resumes it from the durable payload', async () => {
  const ctx = await published();
  try {
    const generation = String(await control(ctx.d.db, 'guest', 'active_generation'));
    const games = gamesOf('pay-');
    const restore = await cutAfterFirstBatch(ctx.port, generation, 'pay-');
    await assert.rejects(() => ctx.store.addGames(games), /cut_after_batch/);
    restore();
    const open = await journal(ctx.d.db, generation);
    assert.equal(open?.cursor, 8);
    const payload = await ctx.d.db.getFirst<{ value: string }>(
      'SELECT value FROM game_library_meta WHERE workspace_id=? AND generation=0 AND key=?',
      ['guest', importPayloadKey(generation, open.digest)],
    );
    assert.equal(JSON.parse(payload!.value).length, 9);

    const session = await restart(ctx);
    assert.equal(session.attached, false);
    assert.equal(session.skippedReason, 'import_pending');
    assert.equal(session.importDigest, open.digest);
    assert.equal(session.importCursor, 8);
    assert.equal(session.importTotal, 9);
    await assert.rejects(() => GameLibraryStore.forWorkspaceRehearsal(ctx.port), /import_pending/);
    const recovery = getProductRehearsalPort();
    assert.ok(recovery);
    await resumeInterruptedImport(recovery);
    await ctx.d.reopen();
    assert.equal(await journal(ctx.d.db, generation), null);
    assert.equal(await importedCount(ctx.d.db, generation, 'pay-'), 9);
    const attached = await ensureProductRehearsalSession({
      kv: ctx.d.kv,
      openDb: async () => ctx.d.db,
      reopen: () => ctx.d.reopen(),
    });
    assert.equal(attached.attached, true);
    const store = await GameLibraryStore.forWorkspaceRehearsal(ctx.port);
    assert.equal((await store.getGame('pay-8'))?.id, 'pay-8');
  } finally {
    await closePublished(ctx);
  }
});

test('restart can abandon the pending import without resupplying the games', async () => {
  const ctx = await published();
  try {
    const generation = String(await control(ctx.d.db, 'guest', 'active_generation'));
    const games = gamesOf('abd-');
    const restore = await cutAfterFirstBatch(ctx.port, generation, 'abd-');
    await assert.rejects(() => ctx.store.addGames(games), /cut_after_batch/);
    restore();
    const session = await restart(ctx);
    assert.equal(session.skippedReason, 'import_pending');
    const recovery = getProductRehearsalPort();
    assert.ok(recovery);
    await abandonInterruptedImport(recovery, session.importDigest!);
    await ctx.d.reopen();
    assert.equal(await journal(ctx.d.db, generation), null);
    assert.equal(await importedCount(ctx.d.db, generation, 'abd-'), 8);
    const kept = await ctx.d.db.getFirst<{ value: string }>(
      'SELECT value FROM game_library_meta WHERE workspace_id=? AND generation=0 AND key=?',
      ['guest', importAbandonedKey(generation, session.importDigest!)],
    );
    assert.equal(JSON.parse(kept!.value).cursor, 8);
    const payload = await ctx.d.db.getFirst<{ value: string }>(
      'SELECT value FROM game_library_meta WHERE workspace_id=? AND generation=0 AND key=?',
      ['guest', importPayloadKey(generation, session.importDigest!)],
    );
    assert.equal(JSON.parse(payload!.value).length, 9);
    const attached = await ensureProductRehearsalSession({
      kv: ctx.d.kv,
      openDb: async () => ctx.d.db,
      reopen: () => ctx.d.reopen(),
    });
    assert.equal(attached.attached, true);
  } finally {
    await closePublished(ctx);
  }
});

test('restart resume refuses a missing payload and keeps the journal', async () => {
  const ctx = await published();
  try {
    const generation = String(await control(ctx.d.db, 'guest', 'active_generation'));
    const games = gamesOf('miss-');
    const restore = await cutAfterFirstBatch(ctx.port, generation, 'miss-');
    await assert.rejects(() => ctx.store.addGames(games), /cut_after_batch/);
    restore();
    const open = await journal(ctx.d.db, generation);
    await ctx.d.db.run(
      'DELETE FROM game_library_meta WHERE workspace_id=? AND generation=0 AND key=?',
      ['guest', importPayloadKey(generation, open.digest)],
    );
    const session = await restart(ctx);
    assert.equal(session.skippedReason, 'import_pending');
    await assert.rejects(() => resumeInterruptedImport(getProductRehearsalPort()!), /import_payload_missing/);
    assert.equal((await journal(ctx.d.db, generation))?.cursor, 8);
    await assert.rejects(() => GameLibraryStore.forWorkspaceRehearsal(ctx.port), /import_pending/);
    assert.equal(await importedCount(ctx.d.db, generation, 'miss-'), 8);
  } finally {
    await closePublished(ctx);
  }
});
