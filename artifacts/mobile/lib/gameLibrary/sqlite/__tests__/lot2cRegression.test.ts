/**
 * Lot 2 completion: finalization cuts around the real commit, and a later
 * restore after an abandoned target.
 */
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { lab } from './lab02c.ts';
import {
  prepareWorkspaceRestore,
  recoverWorkspaceRestore,
  resumeWorkspaceRestore,
  restoreAbandonedKey,
  workspaceBackup,
  workspaceRestoreStatus,
} from '../workspaceRecovery.ts';
import { __setProductRehearsalRuntimeForTests } from '../isolatedRuntime.ts';
import {
  __setProductRehearsalPortForTests,
  clearProductRehearsalSession,
} from '../productRehearsalSession.ts';
import { createPublishedStorageBundle } from '../../../storage/productStorageServices.ts';
import {
  getActiveGameLibraryStore,
  setActiveGameLibraryStore,
} from '../../activeLibraryStore.ts';
import { pixelVc2PreferenceFixtures } from '../rehearsalPreferenceKeys.ts';
import { control } from '../recoveryBlobs.ts';
import {
  armPhysicalBreakpoint,
  clearPhysicalBreakpoint,
  verifyIndependentlyAfterReopen,
} from '../physicalRehearsal.ts';
import { decodeAndValidateBackup } from '../../../personalBackup/format.ts';
import { sourceKey } from '../migrationSource.ts';
import { sha256Hex } from '../fingerprints.ts';

afterEach(() => {
  clearPhysicalBreakpoint();
  __setProductRehearsalRuntimeForTests(null);
  __setProductRehearsalPortForTests(null);
  clearProductRehearsalSession();
  setActiveGameLibraryStore(null);
});

async function publishedLab(n = 16) {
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

async function backupDigest(fileText: string) {
  const decoded = await decodeAndValidateBackup(fileText);
  assert.equal(decoded.ok, true);
  if (!decoded.ok) throw new Error('backup_invalid');
  return sha256Hex(decoded.envelope.docs[sourceKey]!);
}

async function liveDigest(port: Awaited<ReturnType<typeof publishedLab>>['port']) {
  return backupDigest((await workspaceBackup(port)).fileText);
}

async function journalOf(db: Awaited<ReturnType<typeof publishedLab>>['port']['db'], generation: number) {
  return db.getFirst<{ operation_id: string; state: string; progress_cursor: string }>(
    'SELECT operation_id, state, progress_cursor FROM migration_operations WHERE owner_id=? AND target_generation=?',
    ['guest', generation],
  );
}

async function gameCount(db: Awaited<ReturnType<typeof publishedLab>>['port']['db'], generation: number) {
  return (
    (
      await db.getFirst<{ n: number }>(
        'SELECT COUNT(*) AS n FROM games WHERE workspace_id=? AND generation=?',
        ['guest', generation],
      )
    )?.n ?? 0
  );
}

test('before_finalize stops before the intention is cleared, then resume finishes the commit', async () => {
  const { d, port, library, bundle } = await publishedLab();
  try {
    await library.moveGame('g1', 'root');
    const target = await workspaceBackup(port);
    const expected = await backupDigest(target.fileText);
    await library.renameGame('g0', 'Finalize-Drift');
    const safety = await workspaceBackup(port);
    clearProductRehearsalSession();
    __setProductRehearsalPortForTests(port);
    const id = await prepareWorkspaceRestore(port, target.fileText, safety);
    armPhysicalBreakpoint('before_finalize');
    await assert.rejects(() => resumeWorkspaceRestore(port), /physical_force_close:before_finalize/);
    clearPhysicalBreakpoint();
    assert.equal(await control(port.db, 'guest', 'restore_intent'), id);
    assert.equal((await control(port.db, 'guest', 'completed.' + id)) ?? '', '');
    assert.equal(await control(port.db, 'guest', 'active_generation'), '2');
    const status = await workspaceRestoreStatus(port);
    assert.equal(status.pending, true);
    if (status.pending) assert.equal(status.phase, 'documents_pending');
    const resumed = await resumeWorkspaceRestore(port);
    assert.equal(resumed.verified, true);
    assert.equal(await control(port.db, 'guest', 'restore_intent'), '');
    assert.ok(await control(port.db, 'guest', 'completed.' + id));
    const rebound = await createPublishedStorageBundle(port, 'rehearsal');
    assert.equal(await liveDigest(port), expected);
    assert.equal((await verifyIndependentlyAfterReopen(port.db, 'guest')).generation, '2');
    rebound.invalidate();
  } finally {
    bundle.invalidate();
    setActiveGameLibraryStore(null);
    await d.db.close();
  }
});

test('after_finalize stops after the intention is cleared and recovery stays idle', async () => {
  const { d, port, library, bundle } = await publishedLab();
  try {
    await library.moveGame('g1', 'root');
    const target = await workspaceBackup(port);
    const expected = await backupDigest(target.fileText);
    await library.renameGame('g0', 'After-Finalize-Drift');
    const safety = await workspaceBackup(port);
    clearProductRehearsalSession();
    __setProductRehearsalPortForTests(port);
    const id = await prepareWorkspaceRestore(port, target.fileText, safety);
    armPhysicalBreakpoint('after_finalize');
    await assert.rejects(() => resumeWorkspaceRestore(port), /physical_force_close:after_finalize/);
    clearPhysicalBreakpoint();
    assert.equal(await control(port.db, 'guest', 'restore_intent'), '');
    assert.ok(await control(port.db, 'guest', 'completed.' + id));
    assert.equal((await recoverWorkspaceRestore(port)).outcome, 'idle');
    const rebound = await createPublishedStorageBundle(port, 'rehearsal');
    assert.equal(await liveDigest(port), expected);
    assert.equal((await verifyIndependentlyAfterReopen(port.db, 'guest')).integrityOk, true);
    rebound.invalidate();
  } finally {
    bundle.invalidate();
    setActiveGameLibraryStore(null);
    await d.db.close();
  }
});

test('an aborted target stays isolated and two later restores publish free generations', async () => {
  const { d, port, library, bundle } = await publishedLab(24);
  try {
    await library.moveGame('g1', 'root');
    const abandonedTarget = await workspaceBackup(port);
    await library.renameGame('g0', 'Abort-Drift');
    const safety = await workspaceBackup(port);
    clearProductRehearsalSession();
    __setProductRehearsalPortForTests(port);
    await prepareWorkspaceRestore(port, abandonedTarget.fileText, safety);
    await assert.rejects(
      () =>
        resumeWorkspaceRestore({
          ...port,
          point: async (stage, cursor) => {
            if (stage === 'after_commit' && cursor > 0) throw new Error('interrupted');
          },
        }),
      /interrupted/,
    );
    const copied = await gameCount(port.db, 2);
    assert.ok(copied > 0);
    const abandonedJournal = await journalOf(port.db, 2);
    assert.ok(abandonedJournal);
    await port.db.run(
      "UPDATE games SET display_name='Changed after copy', revision=revision+1, updated_at=updated_at+1 WHERE workspace_id='guest' AND generation=1 AND id='g7'",
    );
    await assert.rejects(() => resumeWorkspaceRestore(port), /modified_during_copy/);
    const aborted = await recoverWorkspaceRestore(port);
    assert.equal(aborted.outcome, 'aborted');
    assert.equal(await control(port.db, 'guest', 'restore_intent'), '');
    assert.equal(await control(port.db, 'guest', 'active_generation'), '1');
    assert.equal(await gameCount(port.db, 2), copied);
    assert.equal((await journalOf(port.db, 2))?.operation_id, abandonedJournal!.operation_id);
    assert.ok(
      await control(port.db, 'guest', restoreAbandonedKey(2, abandonedJournal!.operation_id)),
    );

    const firstRestore = await workspaceBackup(port);
    const firstExpected = await backupDigest(firstRestore.fileText);
    await getActiveGameLibraryStore().renameGame('g0', 'First-Retry-Drift');
    const firstSafety = await workspaceBackup(port);
    bundle.invalidate();
    clearProductRehearsalSession();
    __setProductRehearsalPortForTests(port);
    await prepareWorkspaceRestore(port, firstRestore.fileText, firstSafety);
    const firstStatus = await workspaceRestoreStatus(port);
    assert.equal(firstStatus.pending, true);
    if (firstStatus.pending) {
      assert.equal(firstStatus.source, 1);
      assert.equal(firstStatus.target, 3);
    }
    const first = await resumeWorkspaceRestore(port);
    assert.equal(first.verified, true);
    assert.equal(first.generation, 3);
    const firstBundle = await createPublishedStorageBundle(port, 'rehearsal');
    assert.equal(await liveDigest(port), firstExpected);
    assert.equal(await gameCount(port.db, 2), copied);
    assert.equal((await journalOf(port.db, 2))?.operation_id, abandonedJournal!.operation_id);
    firstBundle.invalidate();

    await getActiveGameLibraryStore().renameGame('g0', 'Second-Retry-Drift');
    const secondTarget = await workspaceBackup(port);
    const secondExpected = await backupDigest(secondTarget.fileText);
    await getActiveGameLibraryStore().renameGame('g0', 'Second-Live-Drift');
    const secondSafety = await workspaceBackup(port);
    clearProductRehearsalSession();
    __setProductRehearsalPortForTests(port);
    setActiveGameLibraryStore(null);
    await prepareWorkspaceRestore(port, secondTarget.fileText, secondSafety);
    const secondStatus = await workspaceRestoreStatus(port);
    assert.equal(secondStatus.pending, true);
    if (secondStatus.pending) {
      assert.equal(secondStatus.source, 3);
      assert.equal(secondStatus.target, 4);
    }
    const second = await resumeWorkspaceRestore(port);
    assert.equal(second.verified, true);
    assert.equal(second.generation, 4);
    const secondBundle = await createPublishedStorageBundle(port, 'rehearsal');
    assert.equal(await liveDigest(port), secondExpected);
    assert.equal(await control(port.db, 'guest', 'active_generation'), '4');
    assert.equal(await gameCount(port.db, 2), copied);
    assert.equal((await recoverWorkspaceRestore(port)).outcome, 'idle');
    secondBundle.invalidate();
  } finally {
    bundle.invalidate();
    setActiveGameLibraryStore(null);
    await d.db.close();
  }
});
