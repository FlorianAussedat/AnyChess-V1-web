/**
 * Consolidated restore of a mutated published SQLite library.
 *
 * Restore verifies the live projection used by export. Guards stay on.
 * Failures either resume the pending plan or abort only after the active
 * generation re-verifies. Digests and row contents are compared, not counts alone.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, test } from 'node:test';
import { lab } from './lab02c.ts';
import {
  prepareWorkspaceRestore,
  recoverWorkspaceRestore,
  resumeWorkspaceRestore,
  workspaceBackup,
  workspaceRestoreStatus,
} from '../workspaceRecovery.ts';
import { __setProductRehearsalRuntimeForTests } from '../isolatedRuntime.ts';
import {
  __setProductRehearsalPortForTests,
  clearProductRehearsalSession,
  ensureProductRehearsalSession,
  getProductRehearsalPort,
  getLastRehearsalRestoreRecovery,
  readRehearsalRestoreDiagnostics,
} from '../productRehearsalSession.ts';
import { createPublishedStorageBundle } from '../../../storage/productStorageServices.ts';
import {
  getActiveGameLibraryStore,
  hasInjectedGameLibraryStore,
  setActiveGameLibraryStore,
} from '../../activeLibraryStore.ts';
import { gameLibraryStore } from '../../GameLibraryStore.ts';
import { sourceKey } from '../migrationSource.ts';
import { pixelVc2PreferenceFixtures } from '../rehearsalPreferenceKeys.ts';
import { control } from '../recoveryBlobs.ts';
import { inspectDurableStorageBarrier } from '../../../storage/storageCoordination.ts';
import {
  armPhysicalBreakpoint,
  clearPhysicalBreakpoint,
  verifyIndependentlyAfterReopen,
  __resetPhysicalRehearsalForTests,
} from '../physicalRehearsal.ts';
import { applyRehearsalEdit } from '../rehearsalEdits.ts';
import { libraryRoute } from '../migrationCoordinator.ts';
import { sha256Hex } from '../fingerprints.ts';
import { decodeAndValidateBackup } from '../../../personalBackup/format.ts';
import { classifyPersonalBackupFailure } from '../../../personalBackup/backupFailure.ts';
import { restorePersonalBackup } from '../../../personalBackup/restoreBackup.ts';
import { OpeningsCorpusKeyValueStorage } from '../../../openingsSqlite/OpeningsCorpusKeyValueStorage.ts';
import {
  getOpeningsSqliteDb,
  setOpeningsSqliteForTests,
} from '../../../openingsSqlite/openingsDbSingleton.ts';
import { rawAsyncKeyValueStorage } from '../../../storage/AsyncKeyValueStorage.ts';
import { followLabConnections, handleId } from './lot0Connections.ts';
import {
  assertReattachedSession,
  assertRestoredTitle,
  bounded,
  businessDigest,
} from './lot0Assertions.ts';

const mobileRoot = join(dirname(fileURLToPath(import.meta.url)), '../../../..');

afterEach(() => {
  clearPhysicalBreakpoint();
  __resetPhysicalRehearsalForTests();
  __setProductRehearsalRuntimeForTests(null);
  __setProductRehearsalPortForTests(null);
  clearProductRehearsalSession();
  setActiveGameLibraryStore(null);
  setOpeningsSqliteForTests(null);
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

async function structural(port: Awaited<ReturnType<typeof publishedLab>>['port'], edit: Parameters<typeof applyRehearsalEdit>[1]) {
  await applyRehearsalEdit(port, edit, async () => {
    const route = await port.db.withTransaction((tx) => libraryRoute(tx, port.owner));
    assert.equal(route.backend, 'sqlite_v1');
  });
}

type LibraryProof = {
  digest: string;
  gameCount: number;
  folderCount: number;
  deleted: string[];
  games: Array<{
    id: string;
    folderId: string | null;
    displayName: string | null;
    revision: number;
    updatedAt: number | null;
    moves: unknown;
    annotations: unknown;
  }>;
  folders: Array<{ id: string; name: string; parentId: string | null }>;
};

async function proofFromBackup(fileText: string): Promise<LibraryProof> {
  assert.equal(fileText.startsWith('ANYCHESS1\n'), true);
  const decoded = await decodeAndValidateBackup(fileText);
  assert.equal(decoded.ok, true);
  if (!decoded.ok) throw new Error('backup_invalid');
  const text = decoded.envelope.docs[sourceKey]!;
  const doc = JSON.parse(text) as {
    folders: Array<{ id: string; name: string; parentId: string | null }>;
    games: Array<{
      id: string;
      folderId?: string | null;
      displayName?: string | null;
      revision?: number;
      updatedAt?: number;
      moves?: unknown;
      annotations?: unknown;
    }>;
    syncDeletedIds?: string[];
  };
  return {
    digest: await sha256Hex(text),
    gameCount: doc.games.length,
    folderCount: doc.folders.length,
    deleted: [...(doc.syncDeletedIds ?? [])].sort(),
    games: doc.games
      .map((game) => ({
        id: game.id,
        folderId: game.folderId ?? null,
        displayName: game.displayName ?? null,
        revision: game.revision ?? 1,
        updatedAt: game.updatedAt ?? null,
        moves: game.moves ?? null,
        annotations: game.annotations ?? null,
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    folders: doc.folders
      .map((folder) => ({ id: folder.id, name: folder.name, parentId: folder.parentId ?? null }))
      .sort((a, b) => a.id.localeCompare(b.id)),
  };
}

async function liveProof(port: Awaited<ReturnType<typeof publishedLab>>['port']) {
  const backup = await workspaceBackup(port);
  return proofFromBackup(backup.fileText);
}

async function restoreFile(
  port: Awaited<ReturnType<typeof publishedLab>>['port'],
  fileText: string,
) {
  clearProductRehearsalSession();
  __setProductRehearsalPortForTests(port);
  setActiveGameLibraryStore(null);
  const safety = await workspaceBackup(port);
  await prepareWorkspaceRestore(port, fileText, safety);
  const resumed = await resumeWorkspaceRestore(port);
  assert.equal(resumed.verified, true);
  assert.equal(await control(port.db, 'guest', 'restore_intent'), '');
  return createPublishedStorageBundle(port, 'rehearsal');
}

async function expectReadable(port: Awaited<ReturnType<typeof publishedLab>>['port'], generation: string) {
  const verify = await verifyIndependentlyAfterReopen(port.db, 'guest');
  assert.equal(verify.restorePending, false);
  assert.equal(verify.integrityOk, true);
  assert.equal(verify.handleExpired, false);
  assert.equal(verify.generation, generation);
  const barrier = await inspectDurableStorageBarrier(port.db, 'guest');
  assert.equal(barrier.recoverable, false);
  const library = getActiveGameLibraryStore();
  const counts = await library.libraryCounts();
  assert.ok(counts.games >= 0);
  assert.ok(await library.getGame('g0'));
}

test('mutation matrix restores exported rows, not only counts', async () => {
  const { d, port, library, bundle } = await publishedLab(100);
  try {
    const cases: Array<{
      name: string;
      mutate: (store: typeof library) => Promise<void>;
      check: (proof: LibraryProof) => void;
    }> = [
      {
        name: 'move',
        mutate: (store) => store.moveGame('g1', 'root').then(() => undefined),
        check: (proof) => assert.equal(proof.games.find((game) => game.id === 'g1')?.folderId, 'root'),
      },
      {
        name: 'rename',
        mutate: (store) => store.renameGame('g0', 'Named').then(() => undefined),
        check: (proof) => assert.equal(proof.games.find((game) => game.id === 'g0')?.displayName, 'Named'),
      },
      {
        name: 'annotate',
        mutate: () =>
          structural(port, {
            kind: 'annotate',
            id: 'g2',
            annotations: [{ kind: 'board', updatedAt: 9, payload: { comment: 'note-g2' } }],
          }),
        check: (proof) => {
          const annotations = proof.games.find((game) => game.id === 'g2')?.annotations as
            | Array<{ kind: string; updatedAt: number; payload: { comment?: string } }>
            | undefined;
          assert.equal(annotations?.length, 1);
          assert.equal(annotations?.[0]?.kind, 'board');
          assert.equal(annotations?.[0]?.updatedAt, 9);
          assert.equal(annotations?.[0]?.payload.comment, 'note-g2');
        },
      },
      {
        name: 'create-folder',
        mutate: (store) => store.createFolder('Analyse', null).then(() => undefined),
        check: (proof) => assert.equal(proof.folderCount, 3),
      },
      {
        name: 'rename-folder',
        mutate: (store) => store.renameFolder('child', 'Enfants').then(() => undefined),
        check: (proof) => assert.equal(proof.folders.find((folder) => folder.id === 'child')?.name, 'Enfants'),
      },
      {
        name: 'delete-folder',
        mutate: async (store) => {
          await structural(port, { kind: 'unfiled' });
          await store.deleteFolder('child', { deleteContents: false });
        },
        check: (proof) => {
          assert.equal(proof.folders.some((folder) => folder.id === 'child'), false);
          assert.ok(proof.folders.some((folder) => folder.id === 'folder_system_unfiled'));
          assert.equal(proof.gameCount, 100);
          assert.equal(proof.games.find((game) => game.id === 'g2')?.folderId, 'folder_system_unfiled');
          assert.equal(proof.games.find((game) => game.id === 'g1')?.folderId, 'root');
        },
      },
      {
        name: 'delete-folder-contents',
        mutate: async (store) => {
          const created = await store.createFolder('Temporaire', null);
          await store.moveGame('g8', created.id);
          await store.deleteFolder(created.id, { deleteContents: true });
        },
        check: (proof) => {
          assert.equal(proof.folders.some((folder) => folder.name === 'Temporaire'), false);
          assert.equal(proof.games.some((game) => game.id === 'g8'), false);
          assert.ok(proof.deleted.includes('g8'));
        },
      },
      {
        name: 'delete-game',
        mutate: (store) => store.deleteGame('g3').then(() => undefined),
        check: (proof) => {
          assert.equal(proof.games.some((game) => game.id === 'g3'), false);
          assert.ok(proof.deleted.includes('g3'));
        },
      },
      {
        name: 'combined',
        mutate: async (store) => {
          await store.moveGame('g1', 'root');
          await store.renameGame('g0', 'Combined');
          await structural(port, {
            kind: 'annotate',
            id: 'g2',
            annotations: [{ kind: 'board', updatedAt: 4, payload: { comment: 'combo' } }],
          });
          const created = await store.createFolder('Combo', null);
          await store.renameFolder(created.id, 'Combo-renamed');
          await store.deleteGame('g4');
        },
        check: (proof) => {
          assert.equal(proof.games.find((game) => game.id === 'g1')?.folderId, 'root');
          assert.equal(proof.games.find((game) => game.id === 'g0')?.displayName, 'Combined');
          assert.equal(proof.games.some((game) => game.id === 'g4'), false);
          assert.ok(proof.folders.some((folder) => folder.name === 'Combo-renamed'));
        },
      },
    ];

    for (const item of cases) {
      const store = getActiveGameLibraryStore();
      await item.mutate(store);
      const target = await workspaceBackup(port);
      const expected = await proofFromBackup(target.fileText);
      item.check(expected);
      await store.renameGame('g0', 'Drift-' + item.name);
      const rebound = await restoreFile(port, target.fileText);
      const restored = await liveProof(port);
      assert.deepEqual(restored, expected);
      const reboundLibrary = getActiveGameLibraryStore();
      await expectReadable(port, String(Number(await control(port.db, 'guest', 'active_generation'))));
      assert.equal((await reboundLibrary.getGame('g0'))?.displayName, expected.games.find((game) => game.id === 'g0')?.displayName);
      rebound.invalidate();
      __setProductRehearsalPortForTests(port);
      await createPublishedStorageBundle(port, 'rehearsal');
    }
  } finally {
    bundle.invalidate();
    setActiveGameLibraryStore(null);
    await d.db.close();
  }
});

for (const size of [1001, 5000] as const) {
  test(`mutated ${size} .anychess restore matches exported rows and digest`, async () => {
    const { d, port, library, bundle } = await publishedLab(size);
    try {
      await library.moveGame('g1', 'root');
      await library.renameGame('g0', 'Scale');
      await structural(port, {
        kind: 'annotate',
        id: 'g2',
        annotations: [{ kind: 'board', updatedAt: 3, payload: { comment: 'scale-' + size } }],
      });
      const target = await workspaceBackup(port);
      const expected = await proofFromBackup(target.fileText);
      assert.equal(expected.gameCount, size);
      assert.equal(expected.games.find((game) => game.id === 'g1')?.folderId, 'root');
      assert.ok(expected.games.find((game) => game.id === 'g2')?.moves);
      await library.renameGame('g5', 'Later');
      const beforeDrift = await liveProof(port);
      assert.notEqual(beforeDrift.digest, expected.digest);
      const rebound = await restoreFile(port, target.fileText);
      const restored = await liveProof(port);
      assert.deepEqual(restored, expected);
      assert.equal((await getActiveGameLibraryStore().getGame('g1'))?.folderId, 'root');
      assert.equal((await getActiveGameLibraryStore().getGame('g5'))?.displayName, 'Synth 5');
      await port.reopen();
      const afterRestart = await createPublishedStorageBundle(port, 'rehearsal');
      assert.deepEqual(await liveProof(port), expected);
      await expectReadable(port, '2');
      rebound.invalidate();
      afterRestart.invalidate();
    } finally {
      bundle.invalidate();
      setActiveGameLibraryStore(null);
      await d.db.close();
    }
  });
}

test('successive restores and reopen keep each target digest', async () => {
  const { d, port, library, bundle } = await publishedLab(40);
  try {
    await library.moveGame('g1', 'root');
    const first = await workspaceBackup(port);
    const firstProof = await proofFromBackup(first.fileText);
    await library.renameGame('g0', 'Second');
    const second = await workspaceBackup(port);
    const secondProof = await proofFromBackup(second.fileText);
    assert.notEqual(firstProof.digest, secondProof.digest);

    let rebound = await restoreFile(port, first.fileText);
    assert.deepEqual(await liveProof(port), firstProof);
    rebound.invalidate();
    __setProductRehearsalPortForTests(port);
    await createPublishedStorageBundle(port, 'rehearsal');
    await getActiveGameLibraryStore().renameGame('g6', 'Between');
    rebound = await restoreFile(port, second.fileText);
    assert.deepEqual(await liveProof(port), secondProof);
    await port.reopen();
    rebound.invalidate();
    rebound = await createPublishedStorageBundle(port, 'rehearsal');
    assert.deepEqual(await liveProof(port), secondProof);
    rebound.invalidate();
    rebound = await restoreFile(port, first.fileText);
    assert.deepEqual(await liveProof(port), firstProof);
    const idle = await recoverWorkspaceRestore(port);
    assert.equal(idle.outcome, 'idle');
    await expectReadable(port, '4');
    rebound.invalidate();
  } finally {
    bundle.invalidate();
    setActiveGameLibraryStore(null);
    await d.db.close();
  }
});

test('failures before copy, during copy, before publication and after publication resume or roll back', async () => {
  const { d, port, library, bundle } = await publishedLab(24);
  try {
    await library.moveGame('g1', 'root');
    const target = await workspaceBackup(port);
    const expected = await proofFromBackup(target.fileText);
    await library.renameGame('g0', 'Interrupted');
    const safety = await workspaceBackup(port);
    const activeBefore = await liveProof(port);

    armPhysicalBreakpoint('before_prepare');
    await assert.rejects(
      () => prepareWorkspaceRestore(port, target.fileText, safety),
      /physical_force_close:before_prepare/,
    );
    clearPhysicalBreakpoint();
    assert.equal(await control(port.db, 'guest', 'restore_intent') ?? '', '');
    assert.deepEqual(await liveProof(port), activeBefore);
    await expectReadable(port, '1');

    armPhysicalBreakpoint('after_prepare');
    await assert.rejects(
      () => prepareWorkspaceRestore(port, target.fileText, safety),
      /physical_force_close:after_prepare/,
    );
    clearPhysicalBreakpoint();
    const sealed = await workspaceRestoreStatus(port);
    assert.equal(sealed.pending, true);
    if (sealed.pending) {
      assert.equal(sealed.phase, 'sealed');
      assert.equal(sealed.cursor, 0);
      assert.equal(sealed.source, 1);
      assert.equal(sealed.target, 2);
    }
    const targetRows = await port.db.getFirst<{ n: number }>(
      "SELECT COUNT(*) AS n FROM games WHERE workspace_id='guest' AND generation=2",
    );
    assert.equal(targetRows?.n, 0);
    await assert.rejects(
      () => port.db.withTransaction((tx) => libraryRoute(tx, 'guest')),
      /restore_pending/,
    );
    const pendingVerify = await verifyIndependentlyAfterReopen(port.db, 'guest');
    assert.equal(pendingVerify.restorePending, true);
    assert.equal(pendingVerify.integrityOk, false);
    assert.equal(pendingVerify.handleExpired, false);
    const recovered = await recoverWorkspaceRestore(port);
    assert.equal(recovered.outcome, 'resumed');
    const rebound = await createPublishedStorageBundle(port, 'rehearsal');
    assert.deepEqual(await liveProof(port), expected);
    await expectReadable(port, '2');
    rebound.invalidate();

    __setProductRehearsalPortForTests(port);
    await createPublishedStorageBundle(port, 'rehearsal');
    await getActiveGameLibraryStore().renameGame('g0', 'Copy fail');
    const duringTarget = await workspaceBackup(port);
    const duringProof = await proofFromBackup(duringTarget.fileText);
    await getActiveGameLibraryStore().renameGame('g0', 'During drift');
    const duringSafety = await workspaceBackup(port);
    clearProductRehearsalSession();
    __setProductRehearsalPortForTests(port);
    await prepareWorkspaceRestore(port, duringTarget.fileText, duringSafety);
    await assert.rejects(
      () =>
        resumeWorkspaceRestore({
          ...port,
          point: async (stage) => {
            if (stage === 'inside_batch') throw new Error('interrupted');
          },
        }),
      /interrupted/,
    );
    const duringStatus = await workspaceRestoreStatus(port);
    assert.equal(duringStatus.pending, true);
    const duringRecovery = await recoverWorkspaceRestore(port);
    assert.equal(duringRecovery.outcome, 'resumed');
    const duringBundle = await createPublishedStorageBundle(port, 'rehearsal');
    assert.deepEqual(await liveProof(port), duringProof);
    duringBundle.invalidate();

    __setProductRehearsalPortForTests(port);
    await createPublishedStorageBundle(port, 'rehearsal');
    await getActiveGameLibraryStore().renameGame('g0', 'Before publish');
    const publishTarget = await workspaceBackup(port);
    const publishProof = await proofFromBackup(publishTarget.fileText);
    await getActiveGameLibraryStore().renameGame('g0', 'Publish drift');
    const publishSafety = await workspaceBackup(port);
    clearProductRehearsalSession();
    __setProductRehearsalPortForTests(port);
    await prepareWorkspaceRestore(port, publishTarget.fileText, publishSafety);
    await assert.rejects(
      () =>
        resumeWorkspaceRestore({
          ...port,
          point: async (stage) => {
            if (stage === 'before_publish') throw new Error('interrupted');
          },
        }),
      /interrupted/,
    );
    const beforePublish = await workspaceRestoreStatus(port);
    assert.equal(beforePublish.pending, true);
    if (beforePublish.pending) assert.notEqual(beforePublish.phase, 'documents_pending');
    const publishRecovery = await recoverWorkspaceRestore(port);
    assert.equal(publishRecovery.outcome, 'resumed');
    const publishBundle = await createPublishedStorageBundle(port, 'rehearsal');
    assert.deepEqual(await liveProof(port), publishProof);
    publishBundle.invalidate();

    __setProductRehearsalPortForTests(port);
    await createPublishedStorageBundle(port, 'rehearsal');
    await getActiveGameLibraryStore().renameGame('g0', 'After publish');
    const afterTarget = await workspaceBackup(port);
    const afterProof = await proofFromBackup(afterTarget.fileText);
    await getActiveGameLibraryStore().renameGame('g0', 'After drift');
    const afterSafety = await workspaceBackup(port);
    clearProductRehearsalSession();
    __setProductRehearsalPortForTests(port);
    await prepareWorkspaceRestore(port, afterTarget.fileText, afterSafety);
    armPhysicalBreakpoint('after_publish');
    await assert.rejects(() => resumeWorkspaceRestore(port), /physical_force_close:after_publish/);
    clearPhysicalBreakpoint();
    const afterPublish = await workspaceRestoreStatus(port);
    assert.equal(afterPublish.pending, true);
    if (afterPublish.pending) {
      assert.equal(afterPublish.phase, 'documents_pending');
      assert.equal(afterPublish.target, Number(await control(port.db, 'guest', 'active_generation')));
    }
    const afterRecovery = await recoverWorkspaceRestore(port);
    assert.equal(afterRecovery.outcome, 'resumed');
    assert.equal((await recoverWorkspaceRestore(port)).outcome, 'idle');
    const afterBundle = await createPublishedStorageBundle(port, 'rehearsal');
    assert.deepEqual(await liveProof(port), afterProof);
    await expectReadable(port, String(afterRecovery.outcome === 'resumed' ? afterRecovery.generation : ''));
    afterBundle.invalidate();
  } finally {
    bundle.invalidate();
    setActiveGameLibraryStore(null);
    await d.db.close();
  }
});

test('retryable restore failure keeps the intent; abort needs active-generation proof', async () => {
  const { d, port, library, bundle } = await publishedLab(16);
  try {
    await library.moveGame('g1', 'root');
    const target = await workspaceBackup(port);
    const expected = await proofFromBackup(target.fileText);
    await library.renameGame('g0', 'Held');
    const safety = await workspaceBackup(port);
    clearProductRehearsalSession();
    __setProductRehearsalPortForTests(port);
    await prepareWorkspaceRestore(port, target.fileText, safety);
    await assert.rejects(
      () => resumeWorkspaceRestore({ ...port, freeBytes: 0 }),
      /disk_full/,
    );
    await assert.rejects(() => recoverWorkspaceRestore({ ...port, freeBytes: 0 }), /disk_full/);
    assert.ok(await control(port.db, 'guest', 'restore_intent'));
    assert.equal(await control(port.db, 'guest', 'active_generation'), '1');
    const resumed = await recoverWorkspaceRestore(port);
    assert.equal(resumed.outcome, 'resumed');
    const rebound = await createPublishedStorageBundle(port, 'rehearsal');
    assert.deepEqual(await liveProof(port), expected);
    rebound.invalidate();
  } finally {
    bundle.invalidate();
    setActiveGameLibraryStore(null);
    await d.db.close();
  }
});

test('controlled abort requires a live projection that still verifies', async () => {
  const { d, port, library, bundle } = await publishedLab(16);
  try {
    await library.moveGame('g1', 'root');
    const abortTarget = await workspaceBackup(port);
    await getActiveGameLibraryStore().renameGame('g0', 'Abort drift');
    const abortSafety = await workspaceBackup(port);
    clearProductRehearsalSession();
    __setProductRehearsalPortForTests(port);
    await prepareWorkspaceRestore(port, abortTarget.fileText, abortSafety);
    // Product edits are blocked while restore_intent is live. A direct SQL
    // change makes the safety digest stale without lifting the barrier.
    const abortGeneration = await control(port.db, 'guest', 'active_generation');
    await port.db.run(
      "UPDATE games SET display_name='Changed after prepare', revision=revision+1, updated_at=updated_at+1 WHERE workspace_id='guest' AND generation=? AND id='g7'",
      [Number(abortGeneration)],
    );
    await assert.rejects(() => resumeWorkspaceRestore(port), /modified_during_copy|projection_mismatch|stale_library/);
    const aborted = await recoverWorkspaceRestore(port);
    assert.equal(aborted.outcome, 'aborted');
    if (aborted.outcome === 'aborted') {
      assert.equal(aborted.previousGenerationVerified, true);
      assert.equal(String(aborted.generation), abortGeneration);
    }
    assert.equal(await control(port.db, 'guest', 'restore_intent'), '');
    assert.equal(await control(port.db, 'guest', 'active_generation'), abortGeneration);
    const afterAbort = await createPublishedStorageBundle(port, 'rehearsal');
    const live = await liveProof(port);
    assert.equal(live.games.find((game) => game.id === 'g7')?.displayName, 'Changed after prepare');
    assert.notEqual(live.digest, (await proofFromBackup(abortTarget.fileText)).digest);
    await expectReadable(port, abortGeneration!);
    afterAbort.invalidate();

    __setProductRehearsalPortForTests(port);
    await createPublishedStorageBundle(port, 'rehearsal');
    const proofTarget = await workspaceBackup(port);
    const proofExpected = await liveProof(port);
    await getActiveGameLibraryStore().renameGame('g0', 'Proof drift');
    const proofSafety = await workspaceBackup(port);
    clearProductRehearsalSession();
    __setProductRehearsalPortForTests(port);
    await prepareWorkspaceRestore(port, proofTarget.fileText, proofSafety);
    const proofGeneration = await control(port.db, 'guest', 'active_generation');
    await port.db.run(
      "UPDATE games SET content_fingerprint='corrupt' WHERE workspace_id='guest' AND generation=? AND id='g0'",
      [Number(proofGeneration)],
    );
    await assert.rejects(() => recoverWorkspaceRestore(port), /projection_mismatch|modified_during_copy|count_mismatch/);
    assert.ok(await control(port.db, 'guest', 'restore_intent'));
    assert.equal(await control(port.db, 'guest', 'active_generation'), proofGeneration);
    const still = await port.db.getFirst<{ content_fingerprint: string; display_name: string }>(
      "SELECT content_fingerprint, display_name FROM games WHERE workspace_id='guest' AND generation=? AND id='g0'",
      [Number(proofGeneration)],
    );
    assert.equal(still?.content_fingerprint, 'corrupt');
    assert.equal(still?.display_name, 'Proof drift');
    assert.notEqual(proofExpected.digest, '');
  } finally {
    bundle.invalidate();
    setActiveGameLibraryStore(null);
    await d.db.close();
  }
});

test('vc10 blocked sealed restore resumes on the fix path without wiping the active generation', async () => {
  const { d, port, library, bundle } = await publishedLab(100);
  try {
    await library.moveGame('g1', 'root');
    const target = await workspaceBackup(port);
    const expected = await proofFromBackup(target.fileText);
    await library.renameGame('g0', 'Pixel-Drift');
    const safety = await workspaceBackup(port);
    const before = await liveProof(port);
    clearProductRehearsalSession();
    __setProductRehearsalPortForTests(port);
    bundle.invalidate();
    setActiveGameLibraryStore(null);
    const id = await prepareWorkspaceRestore(port, target.fileText, safety);
    const status = await workspaceRestoreStatus(port);
    assert.equal(status.pending, true);
    if (status.pending) {
      assert.equal(status.id, id);
      assert.equal(status.phase, 'sealed');
      assert.equal(status.cursor, 0);
      assert.equal(status.source, 1);
      assert.equal(status.target, 2);
    }
    assert.equal(await control(port.db, 'guest', 'restore_intent'), id);
    assert.equal(await control(port.db, 'guest', 'active_generation'), '1');
    const empty = await port.db.getFirst<{ n: number }>(
      "SELECT COUNT(*) AS n FROM games WHERE workspace_id='guest' AND generation=2",
    );
    assert.equal(empty?.n, 0);
    assert.equal(await liveDigestDuringIntent(port), before.digest);

    await port.reopen();
    assert.ok(await control(port.db, 'guest', 'restore_intent'));
    clearProductRehearsalSession();
    __setProductRehearsalPortForTests(null);
    const session = await ensureProductRehearsalSession({
      kv: port.kv,
      openDb: async () => port.db,
      reopen: async () => port.reopen(),
      gameCount: 100,
    });
    assert.equal(session.attached, true);
    assert.equal(await control(port.db, 'guest', 'restore_intent'), '');
    const rebound = await createPublishedStorageBundle(port, 'rehearsal');
    assert.deepEqual(await liveProof(port), expected);
    await expectReadable(port, '2');
    const again = await recoverWorkspaceRestore(port);
    assert.equal(again.outcome, 'idle');
    rebound.invalidate();
  } finally {
    setActiveGameLibraryStore(null);
    await d.db.close();
  }
});

async function liveDigestDuringIntent(port: Awaited<ReturnType<typeof publishedLab>>['port']) {
  const { publishedLibraryText } = await import('../liveLibraryProjection.ts');
  const live = await port.db.withTransaction((tx) =>
    publishedLibraryText(tx, { owner: 'guest', kv: port.kv }, { restoreInspection: true }),
  );
  return sha256Hex(live.text);
}

test('a closed Node override stays expired and is not the native open path', async () => {
  const { d, port, bundle } = await publishedLab(8);
  try {
    const stale = port.db;
    setOpeningsSqliteForTests(stale);
    await stale.close();
    assert.equal(stale.usable, false);
    assert.equal(handleId(port.db), handleId(stale));
    await assert.rejects(() => getOpeningsSqliteDb(), /sqlite_handle_expired/);
    assert.equal(
      typeof navigator !== 'undefined' && (navigator as { product?: string }).product === 'ReactNative',
      false,
    );
  } finally {
    bundle.invalidate();
    setActiveGameLibraryStore(null);
    setOpeningsSqliteForTests(null);
  }
});

test('published restore entry point restores a mutated real .anychess file', async () => {
  const { d, port, library, bundle } = await publishedLab(100);
  try {
    await library.moveGame('g1', 'root');
    const target = await workspaceBackup(port);
    const expected = await proofFromBackup(target.fileText);
    const expectedTitle = expected.games.find((game) => game.id === 'g0')?.displayName ?? null;
    assert.ok(expectedTitle);
    const beforeBusiness = await businessDigest(port.db, '1');
    await library.renameGame('g0', 'Entry drift');
    assert.equal((await library.getGame('g0'))?.displayName, 'Entry drift');
    const corpus = new OpeningsCorpusKeyValueStorage(port.kv, async () => port.db);
    if (port.kv.getAllKeys) {
      for (const key of await port.kv.getAllKeys()) {
        const value = await port.kv.getItem(key);
        if (value != null) await rawAsyncKeyValueStorage.setItem(key, value);
      }
    }
    // Factory is installed before restore. Each lab reopen publishes the new
    // handle into the Node override. No reinjection happens after a failure.
    const connections = followLabConnections(port);
    const firstHandle = port.db;
    clearProductRehearsalSession();
    __setProductRehearsalPortForTests(port);
    bundle.invalidate();
    setActiveGameLibraryStore(null);
    const report = await restorePersonalBackup({
      storage: corpus,
      raw: target.fileText,
      expectedOwnerId: 'guest',
    });
    assert.equal(report.ok, true);
    assert.equal(report.ok && 'workspaceRestore' in report ? report.workspaceRestore?.verified : false, true);
    assert.equal(await control(port.db, 'guest', 'restore_intent'), '');
    assert.equal(await control(port.db, 'guest', 'active_generation'), '2');
    const live = await liveProof(port);
    assert.deepEqual(live, expected);
    assert.equal(firstHandle.usable, false);
    assert.equal(port.db.usable, true);
    assert.notEqual(handleId(port.db), handleId(firstHandle));
    assert.ok(connections.trace.some((sample) => sample.source === 'reopen' && sample.usable));
    assert.equal(connections.selector, 'memoryOverride');
    assert.equal(connections.nativePath, false);
    const selected = await getOpeningsSqliteDb();
    assert.equal(selected, port.db);
    assert.equal(selected.usable, true);
    const afterBusiness = await businessDigest(port.db, '2');
    assert.equal(afterBusiness, beforeBusiness);
    const route = await port.db.withTransaction((tx) => libraryRoute(tx, 'guest'));
    const attached = getActiveGameLibraryStore();
    let historicalTitle: string | null = null;
    try {
      historicalTitle = (await gameLibraryStore.getGame('g0'))?.displayName ?? null;
    } catch (error) {
      assert.equal((error as { code?: string }).code, 'read_failed');
      assert.match(String(error), /Game library storage could not be read/);
    }
    assert.notEqual(historicalTitle, expectedTitle);
    assertReattachedSession({
      portPresent: Boolean(getProductRehearsalPort()),
      injectedStore: hasInjectedGameLibraryStore(),
      storeIsHistoricalSingleton: attached === gameLibraryStore,
      route: route.backend,
      generation: (await control(port.db, 'guest', 'active_generation')) ?? null,
      expectedGeneration: '2',
      title: (await attached.getGame('g0'))?.displayName,
      expectedTitle,
      driftTitle: 'Entry drift',
      digest: live.digest,
      expectedDigest: expected.digest,
    });
    assertRestoredTitle((await attached.getGame('g0'))?.displayName, expectedTitle, 'Entry drift');

    const specDir = mkdtempSync(join(tmpdir(), 'lot0-cold-'));
    const specPath = join(specDir, 'spec.json');
    writeFileSync(
      specPath,
      JSON.stringify({
        corpus: d.path,
        generation: '2',
        title: expectedTitle,
        gameCount: expected.gameCount,
        businessDigest: afterBusiness,
      }),
    );
    const child = await bounded(
      Promise.resolve().then(() =>
        spawnSync(
          process.execPath,
          [
            '--experimental-strip-types',
            '--import',
            './scripts/register-tsx-loader.mjs',
            'scripts/lot0-cold-reopen.ts',
            specPath,
          ],
          { cwd: mobileRoot, encoding: 'utf8', timeout: 15_000 },
        ),
      ),
      16_000,
      'cold_reopen_external_timeout',
    );
    assert.equal(child.status, 0, child.stderr || child.stdout);
    const cold = JSON.parse(child.stdout.trim().split('\n').at(-1) ?? '{}') as {
      generation: string;
      title: string;
      gameCount: number;
      businessDigest: string;
      intent: string;
    };
    assert.equal(cold.generation, '2');
    assert.equal(cold.intent, '');
    assert.equal(cold.title, expectedTitle);
    assert.equal(cold.gameCount, expected.gameCount);
    assert.equal(cold.businessDigest, afterBusiness);
  } finally {
    bundle.invalidate();
    setActiveGameLibraryStore(null);
    setOpeningsSqliteForTests(null);
    if (d.db.usable) await d.db.close();
  }
});

test('pending sealed restore exposes real phase and cursor without opening the product route', async () => {
  const { d, port, library, bundle } = await publishedLab(100);
  try {
    await library.moveGame('g1', 'root');
    const target = await workspaceBackup(port);
    await library.renameGame('g0', 'Diag-Drift');
    const safety = await workspaceBackup(port);
    const id = await prepareWorkspaceRestore(port, target.fileText, safety);
    const barrier = await inspectDurableStorageBarrier(port.db, 'guest');
    assert.equal(barrier.reason, 'recoverable');
    assert.equal(barrier.detail, 'workspace_restore');
    assert.equal(barrier.recoverable, true);
    await assert.rejects(
      port.db.withTransaction((tx) => libraryRoute(tx, 'guest')),
    );
    const diag = await readRehearsalRestoreDiagnostics(port);
    assert.equal(diag.pending, true);
    assert.equal(diag.phase, 'sealed');
    assert.equal(diag.cursor, 0);
    assert.equal(diag.source, 1);
    assert.equal(diag.target, 2);
    assert.match(diag.detail, /phase sealed/);
    assert.equal(await control(port.db, 'guest', 'restore_intent'), id);
    const verify = await verifyIndependentlyAfterReopen(port.db, 'guest');
    assert.equal(verify.restorePending, true);
    assert.equal(verify.integrityOk, false);
    assert.equal(verify.barrier.detail, 'workspace_restore');
    clearProductRehearsalSession();
    __setProductRehearsalPortForTests(null);
    const session = await ensureProductRehearsalSession({
      kv: port.kv,
      openDb: async () => port.db,
      reopen: async () => port.reopen(),
      gameCount: 100,
    });
    assert.equal(session.attached, true);
    assert.equal(getLastRehearsalRestoreRecovery().state, 'resumed');
    const after = await readRehearsalRestoreDiagnostics(port);
    assert.equal(after.pending, false);
    assert.equal(await control(port.db, 'guest', 'restore_intent'), '');
  } finally {
    bundle.invalidate();
    setActiveGameLibraryStore(null);
    await d.db.close();
  }
});

test('projection_mismatch and count_mismatch keep restore_apply classification', () => {
  const projection = classifyPersonalBackupFailure(new Error('projection_mismatch'));
  assert.equal(projection.code, 'projection_mismatch');
  assert.equal(projection.phase, 'restore_apply');
  const count = classifyPersonalBackupFailure(new Error('count_mismatch'), 'restore_apply');
  assert.equal(count.code, 'count_mismatch');
  assert.equal(count.phase, 'restore_apply');
  const pending = classifyPersonalBackupFailure(new Error('restore_pending'));
  assert.equal(pending.code, 'restore_pending');
  assert.equal(pending.phase, 'restore_prepare');
});
