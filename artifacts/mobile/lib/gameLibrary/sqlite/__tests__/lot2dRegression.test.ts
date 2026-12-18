/**
 * Lot 2: abandoned import rows stay backupable, and startup recovery
 * can resume or abandon an interrupted import.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, test } from 'node:test';
import { __setProductRehearsalRuntimeForTests } from '../isolatedRuntime.ts';
import { lab } from './lab02c.ts';
import { createPublishedStorageBundle } from '../../../storage/productStorageServices.ts';
import { control } from '../recoveryBlobs.ts';
import { pixelVc2PreferenceFixtures } from '../rehearsalPreferenceKeys.ts';
import { synthGame } from './fixtures.ts';
import {
  getActiveGameLibraryStore,
  setActiveGameLibraryStore,
} from '../../activeLibraryStore.ts';
import {
  clearProductRehearsalSession,
  getProductRehearsalPort,
} from '../productRehearsalSession.ts';
import { GameLibraryStore } from '../../GameLibraryStore.ts';
import {
  abandonInterruptedImport,
  readOpenImportJournal,
  resumeInterruptedImport,
} from '../importRecovery.ts';
import { importDigest } from '../importIdentity.ts';
import {
  prepareWorkspaceRestore,
  resumeWorkspaceRestore,
  workspaceBackup,
} from '../workspaceRecovery.ts';
import { decodeAndValidateBackup } from '../../../personalBackup/format.ts';
import { sourceKey } from '../migrationSource.ts';
import { bootstrapProductRehearsalWorkspace } from '../productRehearsalBootstrap.ts';
import type { OpeningsSqlDatabase } from '../../../openingsSqlite/OpeningsSqliteDatabase.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../../..');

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

async function cutAfterFirstBatch(
  port: { db: OpeningsSqlDatabase },
  generation: string,
  prefix: string,
) {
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

async function backupIds(fileText: string, prefix: string) {
  const decoded = await decodeAndValidateBackup(fileText);
  assert.equal(decoded.ok, true);
  if (!decoded.ok) return [];
  const library = decoded.envelope.docs[sourceKey];
  assert.equal(typeof library, 'string');
  const doc = JSON.parse(library!) as { games: Array<{ id: string }> };
  return doc.games.map((game) => game.id).filter((id) => id.startsWith(prefix));
}

async function expectInterruptedBoot(ctx: Awaited<ReturnType<typeof published>>) {
  await assert.rejects(
    () =>
      bootstrapProductRehearsalWorkspace({
        kv: ctx.d.kv,
        openDb: async () => ctx.d.db,
        reopen: () => ctx.d.reopen(),
      }),
    /Opération interrompue|import_pending|interrupted/,
  );
}

test('abandonment at 8/9 keeps the eight games in the next backup and restore', async () => {
  const ctx = await published();
  try {
    const generation = String(await control(ctx.d.db, 'guest', 'active_generation'));
    const games = gamesOf(9, 'keep-');
    const restoreCut = await cutAfterFirstBatch(ctx.port, generation, 'keep-');
    await assert.rejects(() => ctx.store.addGames(games), /cut_after_batch/);
    restoreCut();
    const digest = await importDigest(
      games,
      games.map((game) => game.folderId ?? null),
    );
    await abandonInterruptedImport(ctx.port, digest);
    assert.equal(await importedCount(ctx.d.db, generation, 'keep-'), 8);
    const seals = await ctx.d.db.getFirst<{ n: number }>(
      `SELECT COUNT(*) AS n FROM game_library_meta
       WHERE workspace_id='guest' AND generation=0 AND key GLOB ?`,
      ['mutation.' + generation + '.*'],
    );
    assert.equal(seals?.n ?? 0, 0);
    const backup = await workspaceBackup(ctx.port);
    assert.deepEqual(await backupIds(backup.fileText, 'keep-'), [
      'keep-0',
      'keep-1',
      'keep-2',
      'keep-3',
      'keep-4',
      'keep-5',
      'keep-6',
      'keep-7',
    ]);
    const safety = await workspaceBackup(ctx.port);
    ctx.bundle.invalidate();
    setActiveGameLibraryStore(null);
    clearProductRehearsalSession();
    await prepareWorkspaceRestore(ctx.port, backup.fileText, safety);
    const resumed = await resumeWorkspaceRestore(ctx.port);
    assert.equal(resumed.verified, true);
    await createPublishedStorageBundle(ctx.port, 'rehearsal');
    const opened = getActiveGameLibraryStore();
    assert.ok(opened);
    for (let i = 0; i < 8; i++) {
      assert.equal((await opened.getGame('keep-' + i))?.id, 'keep-' + i);
    }
    assert.equal(await opened.getGame('keep-8'), null);
  } finally {
    await closePublished(ctx);
  }
});

test('an unexplained extra row still refuses backup after no abandoned import', async () => {
  const ctx = await published();
  try {
    const generation = Number(await control(ctx.d.db, 'guest', 'active_generation'));
    await ctx.d.db.run(
      `INSERT INTO games (
         workspace_id, generation, id, folder_id, display_name, moves_fingerprint,
         content_fingerprint, annotation_fingerprint, headers_json, initial_fen, moves_json,
         has_variations, result, white, black, game_date, imported_at, updated_at, revision,
         source_file_name, platform, external_id, unknown_fields_json, analysis_meta_json
       ) SELECT workspace_id, generation, 'orphan-0', folder_id, display_name, moves_fingerprint,
         content_fingerprint, annotation_fingerprint, headers_json, initial_fen, moves_json,
         has_variations, result, white, black, game_date, imported_at, updated_at, revision,
         source_file_name, platform, external_id, unknown_fields_json, analysis_meta_json
       FROM games WHERE workspace_id='guest' AND generation=? AND id='g0'`,
      [generation],
    );
    await assert.rejects(() => workspaceBackup(ctx.port), /count_mismatch/);
  } finally {
    await closePublished(ctx);
  }
});

test('startup recovery can resume or abandon the interrupted import', async () => {
  const layout = readFileSync(join(root, 'app/_layout.tsx'), 'utf8');
  const recovery = layout.slice(layout.indexOf('function PersonalBackupRecoveryScreen'));
  assert.match(recovery, /resumeInterruptedImport/);
  assert.match(recovery, /abandonInterruptedImport/);
  assert.match(recovery, /rehearsal-import-resume/);
  assert.match(recovery, /rehearsal-import-abandon/);

  const resumeCtx = await published();
  try {
    const generation = String(await control(resumeCtx.d.db, 'guest', 'active_generation'));
    const games = gamesOf(9, 'resume-');
    const restoreCut = await cutAfterFirstBatch(resumeCtx.port, generation, 'resume-');
    await assert.rejects(() => resumeCtx.store.addGames(games), /cut_after_batch/);
    restoreCut();
    resumeCtx.bundle.invalidate();
    setActiveGameLibraryStore(null);
    clearProductRehearsalSession();
    await resumeCtx.d.reopen();
    await expectInterruptedBoot(resumeCtx);
    const recoveryPort = getProductRehearsalPort();
    assert.ok(recoveryPort);
    const journal = await recoveryPort.db.withTransaction((tx) =>
      readOpenImportJournal(tx, recoveryPort.owner),
    );
    assert.equal(journal?.cursor, 8);
    assert.equal(journal?.total, 9);
    await resumeInterruptedImport(recoveryPort);
    const attached = await bootstrapProductRehearsalWorkspace({
      kv: resumeCtx.d.kv,
      openDb: async () => resumeCtx.d.db,
      reopen: () => resumeCtx.d.reopen(),
    });
    assert.equal(attached.stage, 'ready');
    const store = await GameLibraryStore.forWorkspaceRehearsal(resumeCtx.port);
    assert.equal((await store.getGame('resume-8'))?.id, 'resume-8');
  } finally {
    await closePublished(resumeCtx);
  }

  const abandonCtx = await published();
  try {
    const generation = String(await control(abandonCtx.d.db, 'guest', 'active_generation'));
    const games = gamesOf(9, 'drop-');
    const restoreCut = await cutAfterFirstBatch(abandonCtx.port, generation, 'drop-');
    await assert.rejects(() => abandonCtx.store.addGames(games), /cut_after_batch/);
    restoreCut();
    abandonCtx.bundle.invalidate();
    setActiveGameLibraryStore(null);
    clearProductRehearsalSession();
    await abandonCtx.d.reopen();
    await expectInterruptedBoot(abandonCtx);
    const recoveryPort = getProductRehearsalPort();
    assert.ok(recoveryPort);
    const journal = await recoveryPort.db.withTransaction((tx) =>
      readOpenImportJournal(tx, recoveryPort.owner),
    );
    assert.ok(journal?.digest);
    await abandonInterruptedImport(recoveryPort, journal.digest);
    const attached = await bootstrapProductRehearsalWorkspace({
      kv: abandonCtx.d.kv,
      openDb: async () => abandonCtx.d.db,
      reopen: () => abandonCtx.d.reopen(),
    });
    assert.equal(attached.stage, 'ready');
    const nextGeneration = String(await control(abandonCtx.d.db, 'guest', 'active_generation'));
    assert.equal(await importedCount(abandonCtx.d.db, nextGeneration, 'drop-'), 8);
    const store = await GameLibraryStore.forWorkspaceRehearsal(abandonCtx.port);
    assert.equal((await store.getGame('drop-0'))?.id, 'drop-0');
    assert.equal(await store.getGame('drop-8'), null);
    const backup = await workspaceBackup(abandonCtx.port);
    assert.equal((await backupIds(backup.fileText, 'drop-')).length, 8);
  } finally {
    await closePublished(abandonCtx);
  }
});
