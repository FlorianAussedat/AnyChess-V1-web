/**
 * Pixel vc10 restore RCA.
 *
 * Drive export of the real ANYCHESS1 file succeeds. Restore then throws
 * projection_mismatch when the published generation was structurally mutated
 * after migration. confirmSafety rebuilds the live library with
 * publishedDocument, which still verifies SQL against the sealed migration
 * archive plus title seals. A move changes games.folder_id, revision and
 * updated_at. The check stays in place: these tests record the mismatch and
 * the post-failure durable state. They do not skip verification.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, test } from 'node:test';
import { lab } from './lab02c.ts';
import {
  prepareWorkspaceRestore,
  resumeWorkspaceRestore,
  workspaceBackup,
  workspaceRestoreStatus,
} from '../workspaceRecovery.ts';
import { __setProductRehearsalRuntimeForTests } from '../isolatedRuntime.ts';
import {
  __setProductRehearsalPortForTests,
  clearProductRehearsalSession,
  ensureProductRehearsalSession,
} from '../productRehearsalSession.ts';
import { createPublishedStorageBundle } from '../../../storage/productStorageServices.ts';
import {
  getActiveGameLibraryStore,
  setActiveGameLibraryStore,
} from '../../activeLibraryStore.ts';
import { sourceKey, identity } from '../migrationSource.ts';
import { classifyPersonalBackupFailure } from '../../../personalBackup/backupFailure.ts';
import { pixelVc2PreferenceFixtures } from '../rehearsalPreferenceKeys.ts';
import { StorageKeys } from '../../../storage/StorageKeys.ts';
import { control } from '../recoveryBlobs.ts';
import { inspectDurableStorageBarrier, getCombinedBusyLock } from '../../../storage/storageCoordination.ts';
import { verifyIndependentlyAfterReopen } from '../physicalRehearsal.ts';
import { publishedDocument, readSealedMigrationDocument } from '../publishedArchive.ts';
import { openPublishedStore } from '../publishedStore.ts';
import { libraryRoute } from '../migrationCoordinator.ts';
import { sha256Hex } from '../fingerprints.ts';
import { decodeAndValidateBackup } from '../../../personalBackup/format.ts';
import { previewPersonalBackup } from '../../../personalBackup/restoreBackup.ts';
import { buildBackupInventory } from '../../../personalBackup/inventory.ts';
import { applyCorpusKvWrite } from '../../../openingsSqlite/openingsCorpus.ts';
import { OpeningsCorpusKeyValueStorage } from '../../../openingsSqlite/OpeningsCorpusKeyValueStorage.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../../..');

afterEach(() => {
  __setProductRehearsalRuntimeForTests(null);
  __setProductRehearsalPortForTests(null);
  clearProductRehearsalSession();
  setActiveGameLibraryStore(null);
});

async function publishedLab(n = 12) {
  __setProductRehearsalRuntimeForTests(true);
  const d = await lab(n);
  await d.run();
  d.kv.locked = false;
  for (const [key, value] of Object.entries(pixelVc2PreferenceFixtures())) {
    await d.kv.inject(key, value);
  }
  const port = Object.assign(d, { owner: 'guest' as const });
  __setProductRehearsalPortForTests(port);
  const bundle = await createPublishedStorageBundle(port, 'rehearsal');
  return { d, bundle, port, library: getActiveGameLibraryStore() };
}

async function seedTwoOpeningLines(db: Awaited<ReturnType<typeof lab>>['db']) {
  const now = Date.now();
  const file = (id: string, filename: string, pgnText: string) => ({
    id,
    folderId: 'rf1',
    filename,
    displayName: filename,
    importedAt: now,
    pgnText,
    summary: {
      gameCount: 1,
      positionCount: 2,
      branchCount: 0,
      parseSucceeded: true,
      errors: [] as string[],
      warnings: [] as string[],
    },
    enabled: true,
  });
  await applyCorpusKvWrite(
    db,
    StorageKeys.repertoires.key,
    JSON.stringify({
      version: 2,
      folders: [
        {
          id: 'rf1',
          name: 'Sicilienne',
          parentId: null,
          enabled: true,
          createdAt: now,
          updatedAt: now,
        },
      ],
      files: [
        file('ofile1', 'najdorf.pgn', '1. e4 c5 2. Nf3 d6 *'),
        file('ofile2', 'alapin.pgn', '1. e4 c5 2. c3 *'),
      ],
    }),
  );
}

async function sqlProjection(db: Awaited<ReturnType<typeof lab>>['db'], generation: number) {
  const games = await db.getAll<{
    id: string;
    folder_id: string | null;
    display_name: string | null;
    revision: number;
    updated_at: number;
  }>(
    `SELECT id, folder_id, display_name, revision, updated_at
     FROM games WHERE workspace_id='guest' AND generation=? ORDER BY id`,
    [generation],
  );
  const folders = await db.getAll<{ id: string; name: string; parent_id: string | null }>(
    `SELECT id, name, parent_id FROM game_folders
     WHERE workspace_id='guest' AND generation=? ORDER BY id`,
    [generation],
  );
  return {
    games,
    folders,
    digest: await sha256Hex(JSON.stringify({ games, folders })),
  };
}

test('Sauvegardes summary and restore preview count different categories', async () => {
  const { d, port, library, bundle } = await publishedLab(8);
  try {
    await seedTwoOpeningLines(d.db);
    const counts = await library.libraryCounts();
    const backup = await workspaceBackup(port);
    const preview = await previewPersonalBackup(backup.fileText, 'guest');
    assert.equal(preview.ok, true);
    if (!preview.ok) return;
    const inventory = preview.preview.envelope.inventory;
    const rebuilt = buildBackupInventory(preview.preview.envelope.docs);

    // Live published summary: game-library folders, games, lines forced to 0.
    assert.equal(counts.folders, 2);
    assert.equal(counts.games, 8);
    // Preview: repertoire folders, opening training lines, library games.
    assert.equal(inventory.folderCount, 1);
    assert.equal(inventory.lineCount, 2);
    assert.equal(inventory.gameCount, 8);
    assert.deepEqual(
      {
        folderCount: rebuilt.folderCount,
        lineCount: rebuilt.lineCount,
        gameCount: rebuilt.gameCount,
      },
      {
        folderCount: inventory.folderCount,
        lineCount: inventory.lineCount,
        gameCount: inventory.gameCount,
      },
    );
    assert.notEqual(counts.folders, inventory.folderCount);
    assert.notEqual(0, inventory.lineCount);

    const sauvegardes = readFileSync(join(root, 'app/sauvegardes.tsx'), 'utf8');
    assert.match(sauvegardes, /folderCount: counts\.folders/);
    assert.match(sauvegardes, /lineCount: 0/);
    assert.match(sauvegardes, /preview\.envelope\.inventory\.folderCount/);
    assert.match(sauvegardes, /preview\.envelope\.inventory\.lineCount/);
  } finally {
    bundle.invalidate();
    setActiveGameLibraryStore(null);
    await d.db.close();
  }
});

test('structural move: sealed archive and live SQL differ on g1 folder_id, revision, updated_at', async () => {
  const { d, port, library, bundle } = await publishedLab(1001);
  try {
    await library.moveGame('g1', 'root');
    const route = await d.db.withTransaction((tx) => libraryRoute(tx, 'guest'));
    const workspace = await identity(d.kv, 'guest');
    const sealed = await d.db.withTransaction((tx) =>
      readSealedMigrationDocument(tx, 'guest', Number(route.generation), route.lock!, workspace),
    );
    const live = await d.db.withTransaction(async (tx) => {
      const store = await openPublishedStore(tx, 'guest', d.kv);
      try {
        return await store.exportLiveLibrary();
      } finally {
        store.retire();
      }
    });
    const sql = await d.db.getFirst<{
      folder_id: string | null;
      revision: number;
      updated_at: number;
    }>(
      `SELECT folder_id, revision, updated_at FROM games
       WHERE workspace_id='guest' AND generation=? AND id='g1'`,
      [Number(route.generation)],
    );
    const archived = sealed.doc.games.find((game) => game.id === 'g1');
    const exported = live.games.find((game) => game.id === 'g1');
    assert.equal(archived?.folderId, 'child');
    assert.equal(sql?.folder_id, 'root');
    assert.equal(exported?.folderId, 'root');
    assert.equal(archived?.revision ?? 1, 1);
    assert.equal(sql?.revision, 2);
    assert.equal(exported?.revision, 2);
    assert.equal(archived?.updatedAt ?? archived?.source.importedAt, 1700000000000);
    assert.equal(sql?.updated_at, exported?.updatedAt);
    assert.notEqual(sql?.updated_at, archived?.updatedAt ?? archived?.source.importedAt);
    assert.equal(sealed.doc.folders.length, live.folders.length);
    assert.equal(live.games.length, 1001);

    await assert.rejects(
      () =>
        d.db.withTransaction((tx) =>
          publishedDocument(tx, 'guest', Number(route.generation), route.lock!, workspace),
        ),
      /projection_mismatch/,
    );

    const backup = await workspaceBackup(port);
    assert.equal(backup.fileText.startsWith('ANYCHESS1\n'), true);
    const decoded = await decodeAndValidateBackup(backup.fileText);
    assert.equal(decoded.ok, true);
    const libraryDoc = JSON.parse(backup.envelope.docs[sourceKey]!);
    assert.equal(libraryDoc.games.find((game: { id: string }) => game.id === 'g1')?.folderId, 'root');
    assert.equal(libraryDoc.games.length, 1001);
    const decodedLibrary = decoded.ok ? decoded.envelope.docs[sourceKey] : '';
    assert.equal(await sha256Hex(decodedLibrary), await sha256Hex(backup.envelope.docs[sourceKey]!));
  } finally {
    bundle.invalidate();
    setActiveGameLibraryStore(null);
    await d.db.close();
  }
});

test('mutated 1001 .anychess restore fails projection_mismatch and leaves the live generation', async () => {
  const { d, port, library, bundle } = await publishedLab(1001);
  try {
    await seedTwoOpeningLines(d.db);
    await library.moveGame('g1', 'root');
    const beforeExport = await sqlProjection(d.db, 1);
    const created = await workspaceBackup(port);
    assert.equal(created.fileText.startsWith('ANYCHESS1\n'), true);
    const decoded = await decodeAndValidateBackup(created.fileText);
    assert.equal(decoded.ok, true);
    if (!decoded.ok) return;
    assert.equal(
      await sha256Hex(decoded.envelope.docs[sourceKey]!),
      await sha256Hex(created.envelope.docs[sourceKey]!),
    );
    const preview = await previewPersonalBackup(created.fileText, 'guest');
    assert.equal(preview.ok, true);
    if (preview.ok) {
      assert.equal(preview.preview.envelope.inventory.folderCount, 1);
      assert.equal(preview.preview.envelope.inventory.lineCount, 2);
      assert.equal(preview.preview.envelope.inventory.gameCount, 1001);
    }
    const counts = await library.libraryCounts();
    assert.equal(counts.folders, 2);
    assert.equal(counts.games, 1001);

    await library.renameGame('g0', 'Pixel-Drift');
    const beforeRestore = await sqlProjection(d.db, 1);
    assert.notEqual(beforeRestore.digest, beforeExport.digest);
    assert.equal(beforeRestore.games.find((game) => game.id === 'g0')?.display_name, 'Pixel-Drift');

    const corpus = new OpeningsCorpusKeyValueStorage(d.kv, async () => d.db);
    const { restorePersonalBackup } = await import('../../../personalBackup/restoreBackup.ts');
    await assert.rejects(
      () =>
        restorePersonalBackup({
          storage: corpus,
          raw: created.fileText,
          expectedOwnerId: 'guest',
        }),
      (error: unknown) => {
        assert.equal(error instanceof Error ? error.message : String(error), 'projection_mismatch');
        const failure = classifyPersonalBackupFailure(error, 'restore_apply');
        assert.equal(failure.phase, 'restore_apply');
        assert.equal(failure.code, 'unknown');
        assert.equal(failure.detail, 'projection_mismatch');
        return true;
      },
    );

    // Apply never published generation 2. The post-export rename is still there.
    const after = await sqlProjection(d.db, 1);
    assert.equal(after.digest, beforeRestore.digest);
    assert.equal(after.games.find((game) => game.id === 'g0')?.display_name, 'Pixel-Drift');
    assert.equal(after.games.find((game) => game.id === 'g1')?.folder_id, 'root');
    const target = await d.db.getFirst<{ n: number }>(
      "SELECT COUNT(*) AS n FROM games WHERE workspace_id='guest' AND generation=2",
    );
    assert.equal(target?.n, 0);
    assert.equal(await control(d.db, 'guest', 'active_generation'), '1');

    const intent = await control(d.db, 'guest', 'restore_intent');
    assert.ok(intent);
    const status = await workspaceRestoreStatus(port);
    assert.equal(status.pending, true);
    if (status.pending) {
      assert.equal(status.source, 1);
      assert.equal(status.target, 2);
      assert.equal(status.cursor, 0);
      assert.equal(status.phase, 'sealed');
    }
    const barrier = await inspectDurableStorageBarrier(d.db, 'guest');
    assert.equal(barrier.reason, 'recoverable');
    assert.equal(barrier.detail, 'workspace_restore');
    assert.equal(getCombinedBusyLock(), null);

    const verify = await verifyIndependentlyAfterReopen(d.db, 'guest');
    assert.equal(verify.restorePending, true);
    assert.equal(verify.integrityOk, false);
    assert.equal(verify.handleExpired, false);
    assert.equal(verify.backend, null);
    assert.equal(verify.generation, null);
    assert.equal(d.db.usable !== false, true);

    await assert.rejects(
      () =>
        ensureProductRehearsalSession({
          kv: d.kv,
          openDb: async () => d.db,
          reopen: async () => d.reopen(),
        }),
      /restore_pending/,
    );

    // Full reopen does not lift the durable intent. Resume retries the same check.
    await d.reopen();
    assert.equal(d.db.usable !== false, true);
    assert.ok(await control(d.db, 'guest', 'restore_intent'));
    const afterReopen = await verifyIndependentlyAfterReopen(d.db, 'guest');
    assert.equal(afterReopen.restorePending, true);
    assert.equal(afterReopen.integrityOk, false);
    assert.equal(afterReopen.handleExpired, false);
    const afterRestart = await sqlProjection(d.db, 1);
    assert.equal(afterRestart.digest, beforeRestore.digest);
    await assert.rejects(() => resumeWorkspaceRestore(port), /projection_mismatch/);
    assert.ok(await control(d.db, 'guest', 'restore_intent'));
    assert.equal((await sqlProjection(d.db, 1)).digest, beforeRestore.digest);
  } finally {
    bundle.invalidate();
    setActiveGameLibraryStore(null);
    await d.db.close();
  }
});

test('rename-only 1001 restore reverts drift and restores the export digest', async () => {
  const { d, port, library, bundle } = await publishedLab(1001);
  try {
    const target = await workspaceBackup(port);
    const exportDigest = await sha256Hex(target.envelope.docs[sourceKey]!);
    await library.renameGame('g0', 'Pixel-Drift');
    const safety = await workspaceBackup(port);
    assert.notEqual(await sha256Hex(safety.envelope.docs[sourceKey]!), exportDigest);

    clearProductRehearsalSession();
    __setProductRehearsalPortForTests(port);
    bundle.invalidate();
    setActiveGameLibraryStore(null);
    await prepareWorkspaceRestore(port, target.fileText, safety);
    const resumed = await resumeWorkspaceRestore(port);
    assert.equal(resumed.verified, true);
    assert.equal(await control(port.db, 'guest', 'restore_intent'), '');

    const rebound = await createPublishedStorageBundle(port, 'rehearsal');
    const restored = await workspaceBackup(port);
    assert.equal(await sha256Hex(restored.envelope.docs[sourceKey]!), exportDigest);
    assert.equal((await getActiveGameLibraryStore().getGame('g0'))?.displayName, 'Synth 0');
    const verify = await verifyIndependentlyAfterReopen(port.db, 'guest');
    assert.equal(verify.restorePending, false);
    assert.equal(verify.integrityOk, true);
    assert.equal(verify.handleExpired, false);
    assert.equal(verify.generation, '2');
    const barrier = await inspectDurableStorageBarrier(port.db, 'guest');
    assert.equal(barrier.recoverable, false);
    rebound.invalidate();
  } finally {
    setActiveGameLibraryStore(null);
    await d.db.close();
  }
});

test('added folder fails count_mismatch, which is a different restore rejection', async () => {
  const { d, port, library, bundle } = await publishedLab(8);
  try {
    await library.createFolder('Non classées', null);
    const route = await d.db.withTransaction((tx) => libraryRoute(tx, 'guest'));
    const workspace = await identity(d.kv, 'guest');
    await assert.rejects(
      () =>
        d.db.withTransaction((tx) =>
          publishedDocument(tx, 'guest', Number(route.generation), route.lock!, workspace),
        ),
      /count_mismatch/,
    );
    const created = await workspaceBackup(port);
    await library.renameGame('g0', 'Pixel-Drift');
    const safety = await workspaceBackup(port);
    clearProductRehearsalSession();
    __setProductRehearsalPortForTests(port);
    await prepareWorkspaceRestore(port, created.fileText, safety);
    await assert.rejects(() => resumeWorkspaceRestore(port), /count_mismatch/);
    assert.ok(await control(port.db, 'guest', 'restore_intent'));
    assert.equal((await getActiveGameLibraryStore().getGame('g0').catch(() => null))?.displayName ?? null, null);
    const sql = await sqlProjection(port.db, 1);
    assert.equal(sql.games.find((game) => game.id === 'g0')?.display_name, 'Pixel-Drift');
    assert.equal(sql.folders.length, 3);
  } finally {
    bundle.invalidate();
    setActiveGameLibraryStore(null);
    await d.db.close();
  }
});

test('rehearsal console drops identity and paints barrier error when session attach fails', () => {
  const src = readFileSync(join(root, 'app/rehearsal/index.tsx'), 'utf8');
  assert.match(src, /ensureProductRehearsalSession\(\)/);
  assert.match(src, /\.then\(\(\) => refresh\(\)\)/);
  const catchBlock = src.slice(src.indexOf('.catch((error) => {'));
  assert.match(catchBlock, /identity: null/);
  assert.match(catchBlock, /barrier: 'error'/);
  assert.match(catchBlock, /restorePending: null/);
  assert.match(catchBlock, /handleExpired: null/);
  assert.match(src, /readRehearsalBuildIdentity/);
  // Identity is read inside refresh(). The mount catch never calls refresh,
  // so a restore_pending attach failure hides native/JS identity even though
  // the SQLite handle can still be live.
  const refreshStart = src.indexOf('const refresh = useCallback');
  const identityRead = src.indexOf('identity = await readRehearsalBuildIdentity()');
  assert.ok(refreshStart >= 0 && identityRead > refreshStart);
});

test('restore failure copy claims previous data without an integrity proof', () => {
  const messages = readFileSync(join(root, 'lib/i18n/messages.ts'), 'utf8');
  assert.match(
    messages,
    /backup\.restoreFailed': 'Restauration impossible\. Tes données précédentes ont été conservées ou restaurées\.'/,
  );
  const sauvegardes = readFileSync(join(root, 'app/sauvegardes.tsx'), 'utf8');
  assert.match(sauvegardes, /t\('backup\.restoreFailed'\)/);
  assert.match(sauvegardes, /classifyPersonalBackupFailure\(error, 'restore_apply'\)/);
});
