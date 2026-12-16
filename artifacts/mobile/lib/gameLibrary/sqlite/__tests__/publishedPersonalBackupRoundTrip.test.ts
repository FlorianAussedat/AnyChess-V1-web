/**
 * Real .anychess personal backup on a published SQLite library.
 * Distinguishes fixture reload from personal backup create/restore.
 *
 * Root cause of Pixel vc5 « La sauvegarde n'a pas pu être créée »:
 * createPersonalBackup → withLibraryDocuments → checkLegacy → consumer_suspended
 * when publication evidence exists. Transfer / archive / Android share never run.
 */
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { lab } from './lab02c.ts';
import {
  prepareWorkspaceRestore,
  resumeWorkspaceRestore,
  workspaceBackup,
} from '../workspaceRecovery.ts';
import { __setProductRehearsalRuntimeForTests } from '../isolatedRuntime.ts';
import {
  __setProductRehearsalPortForTests,
  clearProductRehearsalSession,
  getProductRehearsalPort,
} from '../productRehearsalSession.ts';
import { createPublishedStorageBundle } from '../../../storage/productStorageServices.ts';
import {
  getActiveGameLibraryStore,
  setActiveGameLibraryStore,
} from '../../activeLibraryStore.ts';
import { sourceKey } from '../migrationSource.ts';
import { classifyPersonalBackupFailure } from '../../../personalBackup/backupFailure.ts';
import { pixelVc2PreferenceFixtures } from '../rehearsalPreferenceKeys.ts';
import { StorageKeys } from '../../../storage/StorageKeys.ts';
import { control, setControl } from '../recoveryBlobs.ts';
import { inspectDurableStorageBarrier } from '../../../storage/storageCoordination.ts';
import {
  rememberVerify,
  sampleLiveLocks,
  verifyIndependentlyAfterReopen,
  buildAnonymizedRehearsalReport,
  __resetPhysicalRehearsalForTests,
} from '../physicalRehearsal.ts';
afterEach(() => {
  __setProductRehearsalRuntimeForTests(null);
  __setProductRehearsalPortForTests(null);
  clearProductRehearsalSession();
  setActiveGameLibraryStore(null);
  __resetPhysicalRehearsalForTests();
});

async function publishedLab(n = 12) {
  __setProductRehearsalRuntimeForTests(true);
  const d = await lab(n);
  await d.run();
  d.kv.locked = false;
  for (const [key, value] of Object.entries(pixelVc2PreferenceFixtures())) {
    await d.kv.inject(key, value);
  }
  // Use the lab object as RecoveryPort so reopen updates d.db in place.
  const port = Object.assign(d, {
    owner: 'guest' as const,
  });
  __setProductRehearsalPortForTests(port);
  const bundle = await createPublishedStorageBundle(port, 'rehearsal');
  return { d, bundle, port, library: getActiveGameLibraryStore() };
}

async function seedOpenings(db: Awaited<ReturnType<typeof lab>>['db']) {
  const { applyCorpusKvWrite } = await import('../../../openingsSqlite/openingsCorpus.ts');
  const now = Date.now();
  const folder = {
    id: 'rf1',
    name: 'Sicilienne',
    parentId: null as string | null,
    enabled: true,
    createdAt: now,
    updatedAt: now,
  };
  const file = {
    id: 'ofile1',
    folderId: 'rf1',
    filename: 'najdorf.pgn',
    displayName: 'Najdorf',
    importedAt: now,
    pgnText: '1. e4 c5 *',
    summary: {
      gameCount: 1,
      positionCount: 2,
      branchCount: 0,
      parseSucceeded: true,
      errors: [] as string[],
      warnings: [] as string[],
    },
    enabled: true,
  };
  await applyCorpusKvWrite(
    db,
    StorageKeys.repertoires.key,
    JSON.stringify({ version: 2, folders: [folder], files: [file] }),
  );
}

function libraryDigest(doc: {
  folders: Array<{ id: string; name: string; parentId: string | null }>;
  games: Array<{
    id: string;
    displayName?: string;
    folderId: string | null;
    moves?: Array<{ san: string }>;
    annotations?: unknown[];
  }>;
}) {
  return {
    folders: doc.folders
      .map((f) => ({ id: f.id, name: f.name, parentId: f.parentId }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    games: doc.games
      .map((g) => ({
        id: g.id,
        displayName: g.displayName ?? null,
        folderId: g.folderId,
        sans: (g.moves ?? []).map((m) => m.san),
        annotationCount: Array.isArray(g.annotations) ? g.annotations.length : 0,
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
  };
}

test('published library: legacy createPersonalBackup admits consumer_suspended (Pixel root cause)', async () => {
  const d = await lab(8);
  await d.run();
  d.kv.locked = false;
  __setProductRehearsalPortForTests(null);
  const { OpeningsCorpusKeyValueStorage } = await import(
    '../../../openingsSqlite/OpeningsCorpusKeyValueStorage.ts'
  );
  const { createPersonalBackup } = await import(
    '../../../personalBackup/createBackup.ts'
  );
  const corpus = new OpeningsCorpusKeyValueStorage(d.kv, async () => d.db);
  await assert.rejects(
    () => createPersonalBackup({ storage: corpus, omitProfile: true }),
    /library_published_backup_requires_workspace_port/,
  );
  const failure = classifyPersonalBackupFailure(new Error('consumer_suspended'));
  assert.equal(failure.code, 'consumer_suspended');
  assert.equal(failure.phase, 'admission');
  await d.db.close();
});

test('published library: createPersonalBackup routes via workspace port to a restorable .anychess', async () => {
  const { d, port, library, bundle } = await publishedLab(10);
  try {
    await seedOpenings(d.db);
    assert.ok(getProductRehearsalPort());
    await library.renameGame('g0', 'Pixel Backup Marker');
    const { OpeningsCorpusKeyValueStorage } = await import(
      '../../../openingsSqlite/OpeningsCorpusKeyValueStorage.ts'
    );
    const { createPersonalBackup } = await import(
      '../../../personalBackup/createBackup.ts'
    );
    const { previewPersonalBackup } = await import(
      '../../../personalBackup/restoreBackup.ts'
    );
    const corpus = new OpeningsCorpusKeyValueStorage(d.kv, async () => d.db);
    const created = await createPersonalBackup({ storage: corpus, omitProfile: true });
    assert.ok(created.fileText.length > 100);
    assert.equal(created.envelope.inventory.gameCount, 10);
    assert.ok(created.envelope.docs[sourceKey]);
    const libraryDoc = JSON.parse(created.envelope.docs[sourceKey]!);
    assert.equal(
      libraryDoc.games.find((g: { id: string }) => g.id === 'g0')?.displayName,
      'Pixel Backup Marker',
    );
    assert.equal(created.envelope.inventory.preferencesIncluded, true);
    assert.ok(created.envelope.docs[StorageKeys.userPreferences.key]);
    assert.ok(created.envelope.docs[StorageKeys.repertoires.key]);

    const preview = await previewPersonalBackup(created.fileText, 'guest');
    assert.equal(preview.ok, true);
    if (preview.ok) {
      assert.equal(preview.preview.envelope.inventory.gameCount, 10);
    }

    const direct = await workspaceBackup(port);
    assert.deepEqual(
      libraryDigest(JSON.parse(created.envelope.docs[sourceKey]!)),
      libraryDigest(JSON.parse(direct.envelope.docs[sourceKey]!)),
    );
  } finally {
    bundle.invalidate();
    setActiveGameLibraryStore(null);
    await d.db.close();
  }
});

test('published library: full .anychess content compare (games/moves/folders/annotations/openings/prefs)', async () => {
  const { d, port, library, bundle } = await publishedLab(10);
  try {
    await library.renameGame('g0', 'Before Export');
    // Fixture games already carry board annotations + moves — assert they survive.
    assert.ok((((await library.getGame('g2')) as { annotations?: unknown[] } | null)?.annotations?.length ?? 0) >= 1);
    assert.ok(((await library.getGame('g0'))?.moves?.length ?? 0) >= 1);
    const folderBefore = (await library.getGame('g1'))?.folderId ?? null;

    const target = await workspaceBackup(port);
    const targetLibrary = JSON.parse(target.envelope.docs[sourceKey]!);
    const targetDigest = libraryDigest(targetLibrary);
    assert.equal(
      targetDigest.games.find((g) => g.id === 'g0')?.displayName,
      'Before Export',
    );
    assert.equal(targetDigest.games.find((g) => g.id === 'g1')?.folderId, folderBefore);
    assert.ok(
      (targetDigest.games.find((g) => g.id === 'g2')?.annotationCount ?? 0) >= 1,
    );
    assert.ok((targetDigest.games.find((g) => g.id === 'g0')?.sans.length ?? 0) >= 1);
    assert.ok(targetDigest.folders.some((f) => f.id === 'child' || f.id === 'root'));
    assert.ok(target.envelope.docs[StorageKeys.userPreferences.key]);
    const prefsBefore = target.envelope.docs[StorageKeys.userPreferences.key];

    await library.renameGame('g0', 'After Export Drift');
    const safety = await workspaceBackup(port);

    clearProductRehearsalSession();
    __setProductRehearsalPortForTests(port);
    bundle.invalidate();
    setActiveGameLibraryStore(null);

    // Restore the pre-move target (rename-only mutation) — proven path.
    await prepareWorkspaceRestore(port, target.fileText, safety);
    await resumeWorkspaceRestore(port);

    const rebound = await createPublishedStorageBundle(port, 'rehearsal');
    const after = getActiveGameLibraryStore();
    assert.equal((await after.getGame('g0'))?.displayName, 'Before Export');
    assert.equal((await after.getGame('g1'))?.folderId, folderBefore);
    const annotated = await after.getGame('g2');
    assert.ok((((annotated as { annotations?: unknown[] } | null)?.annotations?.length ?? 0) >= 1));
    assert.ok(((await after.getGame('g0'))?.moves?.length ?? 0) >= 1);

    const final = await workspaceBackup(port);
    assert.deepEqual(libraryDigest(JSON.parse(final.envelope.docs[sourceKey]!)), targetDigest);
    assert.equal(final.envelope.docs[StorageKeys.userPreferences.key], prefsBefore);

    // Cleared restore_intent must not sticky-block verify.
    assert.equal(await control(port.db, 'guest', 'restore_intent'), '');
    const barrier = await inspectDurableStorageBarrier(port.db, 'guest');
    assert.equal(barrier.recoverable, false);
    const verify = await verifyIndependentlyAfterReopen(port.db, 'guest');
    assert.equal(verify.restorePending, false);
    assert.equal(verify.writableBlocked, false);
    assert.equal(verify.handleExpired, false);
    assert.equal(verify.integrityOk, true);
    rebound.invalidate();
  } finally {
    setActiveGameLibraryStore(null);
    await d.db.close();
  }
});

test('empty restore_intent is not a live durable barrier (Pixel lastVerify sticky)', async () => {
  const d = await lab(4);
  await d.run();
  try {
    await setControl(d.db, d.owner, 'restore_intent', '');
    assert.equal(await control(d.db, d.owner, 'restore_intent'), '');
    const barrier = await inspectDurableStorageBarrier(d.db, d.owner);
    assert.equal(barrier.recoverable, false);
    assert.equal(barrier.reason, 'none');
    const verify = await verifyIndependentlyAfterReopen(d.db, d.owner);
    assert.equal(verify.restorePending, false);
    assert.equal(verify.writableBlocked, false);
    rememberVerify(verify);
    const report = buildAnonymizedRehearsalReport();
    assert.ok(report.lastVerify);
    assert.equal(report.lastVerify.capturedAtIso, verify.capturedAtIso);
    assert.ok(report.liveLocks.sampledAtIso);
    assert.match(report.notes.join(' '), /historical/i);
    const locks = sampleLiveLocks();
    assert.equal(locks.processBusy, null);
  } finally {
    await d.db.close();
  }
});

test('RecoveryPort db getter survives close+reopen (sqlite_handle_expired root)', async () => {
  __setProductRehearsalRuntimeForTests(true);
  const d = await lab(6);
  await d.run();
  d.kv.locked = false;
  let current = d.db;
  const port = {
    owner: 'guest' as const,
    kv: d.kv,
    get db() {
      return current;
    },
    reopen: async () => {
      if (current.usable !== false) await current.close();
      current = await d.reopen();
      return current;
    },
  };
  __setProductRehearsalPortForTests(port);
  await createPublishedStorageBundle(port, 'rehearsal');
  const closed = port.db;
  await port.reopen();
  assert.equal(closed.usable, false);
  assert.notEqual(port.db, closed);
  assert.equal(port.db.usable !== false, true);
  // Frozen snapshot would throw sqlite_handle_expired here.
  await assert.rejects(() => closed.withTransaction(async () => null), /sqlite_handle_expired/);
  const verify = await verifyIndependentlyAfterReopen(port.db, 'guest');
  assert.equal(verify.handleExpired, false);
  assert.equal(verify.integrityOk, true);
  clearProductRehearsalSession();
  await d.db.close();
});

async function walkPublishedIds(library: ReturnType<typeof getActiveGameLibraryStore>) {
  const folderIds = new Set<string>();
  const gameIds = new Set<string>();
  const walkFolders = async (parentId: string | null) => {
    let cursor: string | null = null;
    for (;;) {
      const page = await library.browse(parentId, cursor);
      for (const folder of page.folders) {
        if (folderIds.has(folder.id)) continue;
        folderIds.add(folder.id);
        await walkFolders(folder.id);
      }
      if (!page.nextCursor?.startsWith('f:')) break;
      cursor = page.nextCursor;
    }
  };
  await walkFolders(null);
  let cursor: string | null = null;
  for (;;) {
    const page = await library.browse(undefined, cursor);
    for (const game of page.games) gameIds.add(game.id);
    if (!page.nextCursor) break;
    cursor = page.nextCursor;
  }
  return { folderIds, gameIds };
}

test('Pixel vc7: published SQLite + mutation + snapshot budget still exports a complete .anychess', async () => {
  // Same admission as Pixel Mes sauvegardes: corpus facade suspends legacy
  // docs (consumer_suspended), then workspaceBackup must collect by pages.
  // 1001 games exceeds the UI snapshot budget; a structural move sets
  // mutation_revision so the old path called store.snapshot() and threw
  // library_page_required, classified as [unknown/unknown].
  const { d, library, bundle } = await publishedLab(1001);
  try {
    await seedOpenings(d.db);
    await assert.rejects(() => library.getSnapshot(), /library_page_required/);
    await library.moveGame('g1', 'root');
    const mutated = await d.db.getFirst<{ value: string }>(
      "SELECT value FROM game_library_meta WHERE workspace_id='guest' AND generation=0 AND key='mutation_revision'",
    );
    assert.ok(mutated?.value);
    await assert.rejects(() => library.getSnapshot(), /library_page_required/);

    const { OpeningsCorpusKeyValueStorage } = await import(
      '../../../openingsSqlite/OpeningsCorpusKeyValueStorage.ts'
    );
    const { createPersonalBackup } = await import(
      '../../../personalBackup/createBackup.ts'
    );
    const corpus = new OpeningsCorpusKeyValueStorage(d.kv, async () => d.db);
    const created = await createPersonalBackup({ storage: corpus, omitProfile: true });
    assert.match(created.fileText, /^ANYCHESS1\n/);
    assert.equal(created.envelope.magic, 'anychess.personal-backup');
    assert.equal(created.envelope.inventory.gameCount, 1001);
    assert.ok(created.envelope.docs[StorageKeys.repertoires.key]);
    assert.ok(created.envelope.docs[StorageKeys.userPreferences.key]);
    const libraryDoc = JSON.parse(created.envelope.docs[sourceKey]!);
    assert.equal(libraryDoc.games.length, 1001);
    assert.equal(libraryDoc.folders.length, 2);
    assert.deepEqual(
      [...libraryDoc.syncDeletedIds].sort(),
      ['old', 'removed'],
    );
    assert.equal(
      libraryDoc.games.find((g: { id: string }) => g.id === 'g1')?.folderId,
      'root',
    );
    assert.ok(libraryDoc.games.find((g: { id: string; extra?: unknown }) => g.id === 'g0')?.extra);

    const live = await walkPublishedIds(library);
    const backupGameIds = new Set(libraryDoc.games.map((g: { id: string }) => g.id));
    const backupFolderIds = new Set(libraryDoc.folders.map((f: { id: string }) => f.id));
    assert.equal(backupGameIds.size, 1001);
    for (const id of live.gameIds) assert.ok(backupGameIds.has(id), id);
    for (const id of live.folderIds) assert.ok(backupFolderIds.has(id), id);
    assert.equal(live.gameIds.size, 1001);
    // UI pages are 25; a truncated first page must not be the export.
    assert.ok(live.gameIds.size > 25);
    const counts = await library.libraryCounts();
    assert.equal(counts.games, 1001);
    assert.equal(counts.folders, 2);
  } finally {
    bundle.invalidate();
    setActiveGameLibraryStore(null);
    await d.db.close();
  }
});

test('published backup walks folder pages beyond the 25-row UI slice', async () => {
  const { d, library, bundle } = await publishedLab(60);
  try {
    for (let i = 0; i < 26; i += 1) {
      await library.createFolder(`Pager ${i}`, 'root');
    }
    const snap = await library.getSnapshot();
    assert.equal(snap.games.length, 60);
    const { OpeningsCorpusKeyValueStorage } = await import(
      '../../../openingsSqlite/OpeningsCorpusKeyValueStorage.ts'
    );
    const { createPersonalBackup } = await import(
      '../../../personalBackup/createBackup.ts'
    );
    const corpus = new OpeningsCorpusKeyValueStorage(d.kv, async () => d.db);
    const created = await createPersonalBackup({ storage: corpus, omitProfile: true });
    const libraryDoc = JSON.parse(created.envelope.docs[sourceKey]!);
    const counts = await library.libraryCounts();
    assert.equal(created.envelope.inventory.gameCount, 60);
    assert.equal(libraryDoc.games.length, 60);
    assert.equal(libraryDoc.folders.length, counts.folders);
    assert.ok(libraryDoc.folders.length > 25);
    const names = new Set(libraryDoc.folders.map((f: { name: string }) => f.name));
    for (let i = 0; i < 26; i += 1) assert.ok(names.has(`Pager ${i}`), `Pager ${i}`);
    const gameIds = new Set(libraryDoc.games.map((g: { id: string }) => g.id));
    assert.equal(gameIds.size, 60);
  } finally {
    bundle.invalidate();
    setActiveGameLibraryStore(null);
    await d.db.close();
  }
});

test('published library: move is visible in live .anychess export digest', async () => {
  const { d, port, library, bundle } = await publishedLab(6);
  try {
    await library.moveGame('g1', 'root');
    const backup = await workspaceBackup(port);
    const digest = libraryDigest(JSON.parse(backup.envelope.docs[sourceKey]!));
    assert.equal(digest.games.find((g) => g.id === 'g1')?.folderId, 'root');
  } finally {
    bundle.invalidate();
    setActiveGameLibraryStore(null);
    await d.db.close();
  }
});

test('successive personal restores keep services coherent', async () => {
  const { d, port, library, bundle } = await publishedLab(8);
  try {
    for (let i = 0; i < 3; i++) {
      const marker = `Pass-${i}`;
      await getActiveGameLibraryStore().renameGame('g0', marker);
      const target = await workspaceBackup(port);
      await getActiveGameLibraryStore().renameGame('g0', `Drift-${i}`);
      const safety = await workspaceBackup(port);
      clearProductRehearsalSession();
      __setProductRehearsalPortForTests(port);
      setActiveGameLibraryStore(null);
      await prepareWorkspaceRestore(port, target.fileText, safety);
      await resumeWorkspaceRestore(port);
      await createPublishedStorageBundle(port, 'rehearsal');
      const live = getActiveGameLibraryStore();
      assert.equal((await live.getGame('g0'))?.displayName, marker);
      const page = await live.browse('child', null);
      assert.ok(page.games.length >= 1);
      const verify = await verifyIndependentlyAfterReopen(port.db, 'guest');
      assert.equal(verify.handleExpired, false);
      assert.equal(verify.restorePending, false);
      assert.equal(verify.integrityOk, true);
      // port.db must remain the live handle across reopen inside resume
      assert.equal(port.db.usable !== false, true);
    }
  } finally {
    bundle.invalidate();
    setActiveGameLibraryStore(null);
    await d.db.close();
  }
});
