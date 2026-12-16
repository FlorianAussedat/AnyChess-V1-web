/**
 * Pixel vc10 restore path.
 *
 * Drive export of the real ANYCHESS1 file succeeds. After a structural
 * mutation, the sealed archive still differs from live SQL. Restore must
 * verify the live projection used by export, then restore that file.
 * Sealed checks stay in place for an unmutated generation.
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

    assert.equal(counts.folders, 2);
    assert.equal(counts.games, 8);
    // Preview inventory keeps repertoire folders and opening lines separate
    // from library folders.
    assert.equal(inventory.folderCount, 1);
    assert.equal(inventory.libraryFolderCount, 2);
    assert.equal(inventory.lineCount, 2);
    assert.equal(inventory.gameCount, 8);
    assert.deepEqual(
      {
        folderCount: rebuilt.folderCount,
        lineCount: rebuilt.lineCount,
        gameCount: rebuilt.gameCount,
        libraryFolderCount: rebuilt.libraryFolderCount,
      },
      {
        folderCount: inventory.folderCount,
        lineCount: inventory.lineCount,
        gameCount: inventory.gameCount,
        libraryFolderCount: inventory.libraryFolderCount,
      },
    );
    assert.notEqual(counts.folders, inventory.folderCount);

    const sauvegardes = readFileSync(join(root, 'app/sauvegardes.tsx'), 'utf8');
    assert.match(sauvegardes, /libraryFolderCount: counts\.folders/);
    assert.match(sauvegardes, /backup\.libraryFolders/);
    assert.match(sauvegardes, /backup\.repertoireFolders/);
    assert.match(sauvegardes, /backup\.openingLines/);
    assert.doesNotMatch(sauvegardes, /lineCount: 0/);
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
    const archived = sealed.doc.games.find((game: { id: string }) => game.id === 'g1');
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
    assert.equal(typeof decodedLibrary, 'string');
    assert.equal(await sha256Hex(decodedLibrary ?? ''), await sha256Hex(backup.envelope.docs[sourceKey]!));
  } finally {
    bundle.invalidate();
    setActiveGameLibraryStore(null);
    await d.db.close();
  }
});

test('mutated 1001 .anychess restore verifies the live projection and restores the export', async () => {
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

    clearProductRehearsalSession();
    __setProductRehearsalPortForTests(port);
    bundle.invalidate();
    setActiveGameLibraryStore(null);
    await prepareWorkspaceRestore(port, created.fileText, await workspaceBackup(port));
    const resumed = await resumeWorkspaceRestore(port);
    assert.equal(resumed.verified, true);
    assert.equal(await control(port.db, 'guest', 'restore_intent'), '');
    const rebound = await createPublishedStorageBundle(port, 'rehearsal');
    const restored = await workspaceBackup(port);
    assert.equal(
      await sha256Hex(restored.envelope.docs[sourceKey]!),
      await sha256Hex(created.envelope.docs[sourceKey]!),
    );
    const live = getActiveGameLibraryStore();
    assert.equal((await live.getGame('g0'))?.displayName, 'Synth 0');
    assert.equal((await live.getGame('g1'))?.folderId, 'root');
    assert.equal((await live.getGame('g1') as { revision?: number } | null)?.revision, 2);
    const verify = await verifyIndependentlyAfterReopen(port.db, 'guest');
    assert.equal(verify.restorePending, false);
    assert.equal(verify.integrityOk, true);
    assert.equal(verify.handleExpired, false);
    assert.equal(verify.generation, '2');
    const barrier = await inspectDurableStorageBarrier(port.db, 'guest');
    assert.equal(barrier.recoverable, false);
    assert.equal(getCombinedBusyLock(), null);
    rebound.invalidate();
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

test('added folder still fails the sealed projection, and live restore succeeds', async () => {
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
    const exportDigest = await sha256Hex(created.envelope.docs[sourceKey]!);
    await library.renameGame('g0', 'Pixel-Drift');
    const safety = await workspaceBackup(port);
    clearProductRehearsalSession();
    __setProductRehearsalPortForTests(port);
    await prepareWorkspaceRestore(port, created.fileText, safety);
    const resumed = await resumeWorkspaceRestore(port);
    assert.equal(resumed.verified, true);
    assert.equal(await control(port.db, 'guest', 'restore_intent'), '');
    const rebound = await createPublishedStorageBundle(port, 'rehearsal');
    const restored = await workspaceBackup(port);
    assert.equal(await sha256Hex(restored.envelope.docs[sourceKey]!), exportDigest);
    assert.equal((await getActiveGameLibraryStore().libraryCounts()).folders, 3);
    assert.equal((await getActiveGameLibraryStore().getGame('g0'))?.displayName, 'Synth 0');
    rebound.invalidate();
  } finally {
    bundle.invalidate();
    setActiveGameLibraryStore(null);
    await d.db.close();
  }
});

test('rehearsal console reads identity before session attach and samples the durable barrier', () => {
  const src = readFileSync(join(root, 'app/rehearsal/index.tsx'), 'utf8');
  const mount = src.slice(src.indexOf('useEffect(() => {'));
  const identityAt = mount.indexOf('readRehearsalBuildIdentity()');
  const ensureAt = mount.indexOf('await ensureProductRehearsalSession()');
  assert.ok(identityAt >= 0 && ensureAt > identityAt);
  assert.match(mount, /verifyIndependentlyAfterReopen/);
  assert.match(mount, /sessionError/);
  assert.match(src, /Erreur de session/);
  assert.match(src, /Barrière durable/);
  assert.match(src, /Détail récupération/);
  assert.match(src, /RehearsalIdentityCard/);
  assert.match(src, /L’identité ci-dessus ne dépend pas de cet attachement/);
  assert.doesNotMatch(mount, /barrier: 'error'/);
  const layout = readFileSync(join(root, 'app/_layout.tsx'), 'utf8');
  assert.match(layout, /RehearsalIdentityCard/);
  assert.match(layout, /readRehearsalRestoreDiagnostics/);
  const boot = readFileSync(join(root, 'components/rehearsal/RehearsalBootScreen.tsx'), 'utf8');
  assert.match(boot, /RehearsalIdentityCard/);
  const session = readFileSync(join(root, 'lib/gameLibrary/sqlite/productRehearsalSession.ts'), 'utf8');
  assert.match(session, /readRehearsalRestoreDiagnostics/);
  assert.match(session, /getLastRehearsalRestoreRecovery/);
});

test('restore failure copy requires a verified previous generation', () => {
  const messages = readFileSync(join(root, 'lib/i18n/messages.ts'), 'utf8');
  assert.match(messages, /backup\.restoreFailedVerified/);
  assert.match(messages, /La génération précédente a été vérifiée et reste active/);
  assert.match(messages, /L’état des données précédentes n’a pas pu être confirmé/);
  assert.match(messages, /Aucune conservation ni restauration n’est affirmée sans vérification/);
  assert.doesNotMatch(messages, /conservées ou restaurées/);
  assert.doesNotMatch(messages, /copie de sécurité sont conservées/);
  assert.doesNotMatch(messages, /Protections and the safety copy are kept/);
  const sauvegardes = readFileSync(join(root, 'app/sauvegardes.tsx'), 'utf8');
  assert.match(sauvegardes, /backup\.restoreFailedVerified/);
  assert.match(sauvegardes, /backup\.restoreFailedUnconfirmed/);
  assert.match(sauvegardes, /previousGenerationVerified/);
  assert.match(sauvegardes, /workspace_restore_unverified/);
  const layout = readFileSync(join(root, 'app/_layout.tsx'), 'utf8');
  assert.match(layout, /Aucune conservation ni restauration n’est affirmée sans vérification/);
});
