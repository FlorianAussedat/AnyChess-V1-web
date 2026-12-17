/**
 * Rehearsal import-journal cut. Not the restore frontier after_prepare.
 */
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { __setProductRehearsalRuntimeForTests } from '../isolatedRuntime.ts';
import { lab } from './lab02c.ts';
import { createPublishedStorageBundle } from '../../../storage/productStorageServices.ts';
import { control } from '../recoveryBlobs.ts';
import { pixelVc2PreferenceFixtures } from '../rehearsalPreferenceKeys.ts';
import { setActiveGameLibraryStore } from '../../activeLibraryStore.ts';
import { clearProductRehearsalSession } from '../productRehearsalSession.ts';
import { GameLibraryStore } from '../../GameLibraryStore.ts';
import { readOpenImportJournal, resumeInterruptedImport } from '../importRecovery.ts';
import { importJournalKey } from '../importAdmission.ts';
import {
  armImportJournalCut,
  rehearsalImportGames,
  __resetImportJournalCutForTests,
} from '../importJournalCut.ts';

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

test('import journal cut stays rehearsal-only and leaves import.journal open at 8/9', async () => {
  __setProductRehearsalRuntimeForTests(false);
  assert.throws(() => armImportJournalCut(), /rehearsal_only/);

  const ctx = await published();
  try {
    const generation = String(await control(ctx.d.db, 'guest', 'active_generation'));
    armImportJournalCut();
    await assert.rejects(
      () => ctx.store.addGames(rehearsalImportGames('cut')),
      /import_journal_cut:8/,
    );
    const journal = await ctx.d.db.withTransaction((tx) => readOpenImportJournal(tx, 'guest'));
    assert.ok(journal);
    assert.equal(journal?.cursor, 8);
    assert.equal(journal?.total, 9);
    const row = await ctx.d.db.getFirst<{ key: string }>(
      'SELECT key FROM game_library_meta WHERE workspace_id=? AND generation=0 AND key=?',
      ['guest', importJournalKey(Number(generation))],
    );
    assert.equal(row?.key, 'import.journal.' + generation);
    const imported = await ctx.d.db.getFirst<{ n: number }>(
      'SELECT COUNT(*) AS n FROM games WHERE workspace_id=? AND generation=? AND id GLOB ?',
      ['guest', Number(generation), 'cut-*'],
    );
    assert.equal(imported?.n, 8);
    await resumeInterruptedImport(ctx.port);
    assert.equal(await ctx.d.db.withTransaction((tx) => readOpenImportJournal(tx, 'guest')), null);
    const resumed = await ctx.d.db.getFirst<{ n: number }>(
      'SELECT COUNT(*) AS n FROM games WHERE workspace_id=? AND generation=? AND id GLOB ?',
      ['guest', Number(generation), 'cut-*'],
    );
    assert.equal(resumed?.n, 9);
  } finally {
    ctx.bundle.invalidate();
    if (ctx.d.db.usable) await ctx.d.db.close();
  }
});
