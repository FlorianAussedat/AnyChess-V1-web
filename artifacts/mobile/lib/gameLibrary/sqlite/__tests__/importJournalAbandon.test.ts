/**
 * Scenario J path: rehearsal import cut at 8/9, abandon, keep eight games,
 * then backup and restore those eight games. Not a resume.
 */
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { __setProductRehearsalRuntimeForTests } from '../isolatedRuntime.ts';
import { lab } from './lab02c.ts';
import { createPublishedStorageBundle } from '../../../storage/productStorageServices.ts';
import { control } from '../recoveryBlobs.ts';
import { pixelVc2PreferenceFixtures } from '../rehearsalPreferenceKeys.ts';
import {
  getActiveGameLibraryStore,
  setActiveGameLibraryStore,
} from '../../activeLibraryStore.ts';
import { clearProductRehearsalSession } from '../productRehearsalSession.ts';
import { GameLibraryStore } from '../../GameLibraryStore.ts';
import { abandonInterruptedImport, readOpenImportJournal } from '../importRecovery.ts';
import {
  armImportJournalCut,
  rehearsalImportGames,
  __resetImportJournalCutForTests,
} from '../importJournalCut.ts';
import {
  prepareWorkspaceRestore,
  resumeWorkspaceRestore,
  workspaceBackup,
} from '../workspaceRecovery.ts';
import { decodeAndValidateBackup } from '../../../personalBackup/format.ts';
import { sourceKey } from '../migrationSource.ts';
import { bootstrapProductRehearsalWorkspace } from '../productRehearsalBootstrap.ts';

afterEach(() => {
  __resetImportJournalCutForTests();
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

async function backupIds(fileText: string, prefix: string) {
  const decoded = await decodeAndValidateBackup(fileText);
  assert.equal(decoded.ok, true);
  if (!decoded.ok) return [];
  const library = decoded.envelope.docs[sourceKey];
  assert.equal(typeof library, 'string');
  const doc = JSON.parse(library!) as { games: Array<{ id: string }> };
  return doc.games.map((game) => game.id).filter((id) => id.startsWith(prefix)).sort();
}

test('abandon at 8/9 keeps the eight games through backup and restore', async () => {
  const ctx = await published();
  try {
    armImportJournalCut();
    await assert.rejects(
      () => ctx.store.addGames(rehearsalImportGames('rehearsal-j')),
      /import_journal_cut:8/,
    );
    const journal = await ctx.d.db.withTransaction((tx) => readOpenImportJournal(tx, 'guest'));
    assert.equal(journal?.cursor, 8);
    assert.equal(journal?.total, 9);
    assert.ok(journal?.digest);
    ctx.bundle.invalidate();
    setActiveGameLibraryStore(null);
    clearProductRehearsalSession();
    await ctx.d.reopen();
    await assert.rejects(
      () =>
        bootstrapProductRehearsalWorkspace({
          kv: ctx.d.kv,
          openDb: async () => ctx.d.db,
          reopen: () => ctx.d.reopen(),
        }),
      /Opération interrompue|import_pending|interrupted/,
    );
    const { getProductRehearsalPort } = await import('../productRehearsalSession.ts');
    const recoveryPort = getProductRehearsalPort();
    assert.ok(recoveryPort);
    await abandonInterruptedImport(recoveryPort!, journal!.digest);
    const attached = await bootstrapProductRehearsalWorkspace({
      kv: ctx.d.kv,
      openDb: async () => ctx.d.db,
      reopen: () => ctx.d.reopen(),
    });
    assert.equal(attached.stage, 'ready');
    const generation = String(await control(ctx.d.db, 'guest', 'active_generation'));
    const kept = await ctx.d.db.getFirst<{ n: number }>(
      'SELECT COUNT(*) AS n FROM games WHERE workspace_id=? AND generation=? AND id GLOB ?',
      ['guest', Number(generation), 'rehearsal-j-*'],
    );
    assert.equal(kept?.n, 8);
    const store = await GameLibraryStore.forWorkspaceRehearsal(ctx.port);
    for (let index = 0; index < 8; index += 1) {
      assert.equal((await store.getGame(`rehearsal-j-${index}`))?.id, `rehearsal-j-${index}`);
    }
    assert.equal(await store.getGame('rehearsal-j-8'), null);
    const backup = await workspaceBackup(ctx.port);
    assert.deepEqual(await backupIds(backup.fileText, 'rehearsal-j-'), [
      'rehearsal-j-0',
      'rehearsal-j-1',
      'rehearsal-j-2',
      'rehearsal-j-3',
      'rehearsal-j-4',
      'rehearsal-j-5',
      'rehearsal-j-6',
      'rehearsal-j-7',
    ]);
    const safety = await workspaceBackup(ctx.port);
    clearProductRehearsalSession();
    setActiveGameLibraryStore(null);
    await prepareWorkspaceRestore(ctx.port, backup.fileText, safety);
    const restored = await resumeWorkspaceRestore(ctx.port);
    assert.equal(restored.verified, true);
    await createPublishedStorageBundle(ctx.port, 'rehearsal');
    const opened = getActiveGameLibraryStore();
    assert.ok(opened);
    for (let index = 0; index < 8; index += 1) {
      assert.equal((await opened.getGame(`rehearsal-j-${index}`))?.id, `rehearsal-j-${index}`);
    }
    assert.equal(await opened.getGame('rehearsal-j-8'), null);
  } finally {
    if (ctx.d.db.usable) await ctx.d.db.close();
  }
});
