import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { NodeOpeningsSqlDatabase } from '../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { adoptGuestDatabaseIntoAccount, createAccountSpace, openAccountSpace } from '../accountSpace.ts';
import { SQLITE_PREVIEW_META, SQLITE_PREVIEW_VALIDATED_FILE } from '../constants.ts';
import { publishGenerationBackup } from '../generationBackupProtocol.ts';
import { admitGuestAccessForTests, closeGuestDatabaseForTests, setGuestDatabaseOpenerForTests } from '../guestAccess.ts';
import {
  restoreGuestGenerationBackup,
  setGuestBackupRebindForTests,
  setGuestBackupRuntimeForTests,
} from '../guestBackupSession.ts';
import { writeSyntheticGuestBusiness } from '../guestBusiness.ts';
import { createGuestGameLibraryStore } from '../guestLibraryStore.ts';
import { validateGuestSnapshot } from '../guestSnapshotValidate.ts';
import { openOrCreateGuestSpace } from '../guestSpace.ts';
import { createNodeGenerationBackupRuntime } from '../nodeBackupRuntime.ts';
import { createNodeSqlitePreviewFs } from '../nodeFs.ts';
import { publishOwnerSession, resetOwnerSessionForTests } from '../ownerSessionContext.ts';
import { inspectNativeIdentity, readNativeIdentity } from '../schemaGuard.ts';
import {
  createSqliteCloudBackup,
  restoreSqliteCloudBackup,
  setSqliteCloudBackupContextForTests,
} from '../sqliteCloudBackupSession.ts';
import {
  isForeignLogicalDigestVersion,
  SQLITE_CLOUD_DIGEST_EXCLUDED,
  sqliteCloudLogicalDigest,
  sqliteCloudLogicalDigestVersion,
} from '../sqliteCloudLogicalDigest.ts';
import { readSyncMeta } from '../sync/migrate.ts';
import * as outbox from '../sync/outbox.ts';
import {
  beginSyncReconcile,
  captureSyncStateBeforeRestore,
  readSyncReconcileJournal,
  reconcileSyncStateAfterRestore,
  resumeSyncReconcileJournal,
  setSyncReconcileFaultsForTests,
  syncReconcileJournalPath,
  syncReconcileObligationPath,
} from '../sync/restore.ts';
import { SYNC_FOUNDATION_COLUMNS, SYNC_FOUNDATION_TABLES, SYNC_OUTBOX_STATUSES } from '../sync/schema.ts';
import { removeSqlitePreviewTempRoot } from './sqlitePreviewTempRoot.ts';
import { bindCloud, bindLocal, bootRecovery, OWNER, paths } from './syncRestoreFixture.ts';

const here = dirname(fileURLToPath(import.meta.url));
const dirs: string[] = [];

async function tempDir() {
  const dir = await mkdtemp(join(tmpdir(), 'lot05b-hard-'));
  dirs.push(dir);
  return dir;
}

afterEach(async () => {
  setSyncReconcileFaultsForTests(null);
  setSqliteCloudBackupContextForTests(null);
  setGuestBackupRuntimeForTests(null);
  setGuestBackupRebindForTests(null);
  setGuestDatabaseOpenerForTests(null);
  admitGuestAccessForTests(null);
  await closeGuestDatabaseForTests();
  resetOwnerSessionForTests();
  delete process.env.EXPO_PUBLIC_ANYCHESS_VARIANT;
  while (dirs.length) await removeSqlitePreviewTempRoot(dirs.pop()!);
});

async function use<T>(path: string, work: (db: NodeOpeningsSqlDatabase) => Promise<T>): Promise<T> {
  const db = NodeOpeningsSqlDatabase.open(path);
  try {
    return await work(db);
  } finally {
    await db.close();
  }
}

async function account(dir: string, spaceId = 'space-a', owner = OWNER) {
  const { activeDb } = paths(dir);
  await use(activeDb, async (db) => {
    await createAccountSpace(db, owner, spaceId);
    await writeSyntheticGuestBusiness(db, spaceId);
    await outbox.armLocalSyncFoundation(db);
  });
  return activeDb;
}

async function downgradeToVc5(db: NodeOpeningsSqlDatabase) {
  for (const table of SYNC_FOUNDATION_TABLES) await db.exec(`DROP TABLE ${table}`);
  await db.exec('ALTER TABLE game_annotations DROP COLUMN revision');
  await db.run('UPDATE meta SET value = ? WHERE key = ?', ['1', SQLITE_PREVIEW_META.schema]);
}

function mutate(db: NodeOpeningsSqlDatabase, entityId: string, revision: number, extra: Partial<outbox.SyncMutation> = {}) {
  return db.withTransaction((tx) =>
    outbox.recordSyncMutation(tx, {
      ownerId: OWNER,
      entityKind: 'folder',
      entityId,
      opKind: 'update',
      localRevision: revision,
      payload: JSON.stringify({ id: entityId, rev: revision }),
      ...extra,
    }),
  );
}

const ops = (db: NodeOpeningsSqlDatabase, entityId?: string) =>
  entityId
    ? db.getAll<outbox.SyncOutboxRow>('SELECT * FROM sync_outbox WHERE entity_id = ? ORDER BY seq', [entityId])
    : db.getAll<outbox.SyncOutboxRow>('SELECT * FROM sync_outbox ORDER BY seq');

async function memoryAccount() {
  const db = NodeOpeningsSqlDatabase.open();
  await createAccountSpace(db, OWNER, 'space-a');
  await outbox.armLocalSyncFoundation(db);
  return db;
}

async function backup(kind: 'local' | 'cloud', dir: string, spaceId = 'space-a') {
  const runtime = createNodeGenerationBackupRuntime();
  const { activeDb, root } = paths(dir);
  if (kind === 'local') {
    const manifest = await publishGenerationBackup(runtime, {
      root,
      sourceDb: activeDb,
      spaceId,
      generation: '1',
      owner: OWNER,
      id: 'gen-1',
    });
    return manifest.id;
  }
  bindCloud(dir, runtime, spaceId);
  const created = await createSqliteCloudBackup();
  setSqliteCloudBackupContextForTests(null);
  return created.meta.id;
}

async function restore(kind: 'local' | 'cloud', dir: string, id: string, runtime = createNodeGenerationBackupRuntime()) {
  if (kind === 'local') {
    bindLocal(dir, runtime, OWNER, 'space-a');
    await restoreGuestGenerationBackup(id);
  } else {
    bindCloud(dir, runtime, 'space-a');
    await restoreSqliteCloudBackup(id);
  }
}

function child(dir: string, kind: string, mode: string, id: string) {
  return spawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      '--import',
      './scripts/register-tsx-loader.mjs',
      join(here, 'syncReconcileCrash.probe.ts'),
      dir,
      kind,
      mode,
      id,
      OWNER,
      'space-a',
    ],
    { cwd: join(here, '../../..'), encoding: 'utf8', timeout: 30000 },
  );
}

describe('Lot 05B restore hardening', () => {
  for (const kind of ['local', 'cloud'] as const) {
    it(`${kind}: keeps both versions of a coalesced op_id and continues the sequence`, async () => {
      const dir = await tempDir();
      const db = await account(dir);
      const opId = await use(db, (d) => mutate(d, 'f1', 1));
      const id = await backup(kind, dir);
      await use(db, async (d) => {
        assert.equal(await mutate(d, 'f1', 2), opId);
        await mutate(d, 'f2', 1);
      });
      await restore(kind, dir, id);
      assert.equal(existsSync(syncReconcileJournalPath(paths(dir).root)), false);
      await use(db, async (d) => {
        const rows = await ops(d, 'f1');
        assert.deepEqual(rows.map((row) => row.local_revision).sort(), [1, 2]);
        assert.ok(rows.every((row) => row.status === 'conflict'));
        const versions = await outbox.listSyncConflictVersions(d, OWNER, 'folder', 'f1');
        assert.deepEqual(versions.map((v) => v.revision), [1, 2]);
        assert.equal((await ops(d, 'f2'))[0]?.status, 'conflict');
        for (let i = 0; i < 5; i++) await mutate(d, `new${i}`, 1);
        const all = await ops(d);
        assert.equal(new Set(all.map((row) => row.seq)).size, all.length);
        assert.ok(Number(await readSyncMeta(d, 'next_seq')) > all.at(-1)!.seq);
        await validateGuestSnapshot(d, 'space-a', '1', OWNER);
      });
    });

    it(`${kind}: successive restores keep every unresolved version once`, async () => {
      const dir = await tempDir();
      const db = await account(dir);
      await use(db, (d) => mutate(d, 'f1', 1));
      const id = await backup(kind, dir);
      await use(db, (d) => mutate(d, 'f1', 2));
      await restore(kind, dir, id);
      await closeGuestDatabaseForTests();
      await use(db, async (d) => {
        await mutate(d, 'f1', 3);
        await mutate(d, 'f1', 4);
      });
      for (let round = 0; round < 3; round++) {
        await restore(kind, dir, id);
        await closeGuestDatabaseForTests();
        await use(db, async (d) => {
          const versions = await outbox.listSyncConflictVersions(d, OWNER, 'folder', 'f1');
          assert.deepEqual(versions.map((v) => v.revision), [1, 2, 3, 4]);
          const rows = await ops(d, 'f1');
          assert.deepEqual(rows.map((row) => row.local_revision).sort(), [1, 2, 3, 4]);
          assert.ok(rows.every((row) => row.status === 'conflict'));
          assert.equal((await outbox.listPendingSyncOps(d, OWNER)).length, 0);
          assert.equal(await readSyncMeta(d, 'restore_epoch'), String(round + 2));
        });
      }
    });

    it(`${kind}: a sent operation stays immutable after restore`, async () => {
      const dir = await tempDir();
      const db = await account(dir);
      const opId = (await use(db, (d) => mutate(d, 'f1', 1)))!;
      const id = await backup(kind, dir);
      await use(db, (d) => outbox.markSyncOpInFlight(d, opId));
      await restore(kind, dir, id);
      await use(db, async (d) => {
        const next = await mutate(d, 'f1', 2);
        assert.notEqual(next, opId);
        const [sent, fresh] = await ops(d, 'f1');
        assert.equal(sent.op_id, opId);
        assert.equal(sent.status, 'retry');
        assert.equal(sent.local_revision, 1);
        assert.equal(fresh.status, 'pending');
        assert.equal(fresh.restore_epoch, 1);
      });
    });

    it(`${kind}: an acknowledged operation is not reactivated by an older backup`, async () => {
      const dir = await tempDir();
      const db = await account(dir);
      const opId = (await use(db, (d) => mutate(d, 'f1', 1)))!;
      const id = await backup(kind, dir);
      await use(db, async (d) => {
        await outbox.markSyncOpInFlight(d, opId);
        await outbox.acknowledgeSyncOp(d, opId, outbox.syncAckProof((await ops(d, 'f1'))[0]), undefined, 7);
      });
      await restore(kind, dir, id);
      await closeGuestDatabaseForTests();
      await use(db, async (d) => {
        assert.equal((await ops(d, 'f1'))[0].status, 'acked');
        const state = await d.getFirst<{ remote_revision: number }>("SELECT remote_revision FROM sync_entity_state WHERE entity_id = 'f1'");
        assert.equal(state?.remote_revision, 7);
        await outbox.pruneAckedSyncOps(d, Date.now() + 200 * 86400000);
      });
      await restore(kind, dir, id);
      await use(db, async (d) => {
        const [row] = await ops(d, 'f1');
        assert.equal(row.status, 'conflict');
        assert.equal(row.last_error, 'restored_backup_operation');
        assert.equal((await outbox.listPendingSyncOps(d, OWNER)).length, 0);
      });
    });

    for (const fault of ['truncated', 'rename', 'syncFile'] as const) {
      it(`${kind}: journal publication failure ${fault} keeps the original`, async () => {
        const dir = await tempDir();
        const db = await account(dir);
        const id = await backup(kind, dir);
        await use(db, (d) => mutate(d, 'f1', 1));
        const runtime = createNodeGenerationBackupRuntime();
        const { writeText, rename, syncFile } = runtime.fs;
        runtime.fs.writeText = async (path, body) =>
          writeText(path, fault === 'truncated' && path.includes('sync-reconcile') ? body.slice(0, 30) : body);
        runtime.fs.rename = async (from, to) => {
          if (fault === 'rename' && from.includes('sync-reconcile')) throw new Error('rename');
          await rename(from, to);
        };
        runtime.fs.syncFile = async (path) => {
          if (fault === 'syncFile' && path.includes('sync-reconcile')) throw new Error('syncFile');
          await syncFile?.(path);
        };
        await assert.rejects(restore(kind, dir, id, runtime));
        assert.equal(existsSync(syncReconcileJournalPath(paths(dir).root)), false);
        await use(db, async (d) => assert.equal((await ops(d, 'f1'))[0]?.status, 'pending'));
      });
    }

    it(`${kind}: a missing reconciliation journal blocks recovery of a linked restore`, async () => {
      const dir = await tempDir();
      const db = await account(dir);
      const id = await backup(kind, dir);
      await use(db, (d) => mutate(d, 'f1', 1));
      const crashed = child(dir, kind, 'before-file-journal-clear', id);
      assert.equal(crashed.status, 77, crashed.stderr);
      const journal = syncReconcileJournalPath(paths(dir).root);
      const saved = readFileSync(journal, 'utf8');
      writeFileSync(journal, '');
      await assert.rejects(bootRecovery(dir, OWNER, 'space-a'), /journal_empty/);
      writeFileSync(journal, saved.slice(0, -5));
      await assert.rejects(bootRecovery(dir, OWNER, 'space-a'), /journal_unreadable/);
      await createNodeGenerationBackupRuntime().fs.remove(journal);
      await assert.rejects(bootRecovery(dir, OWNER, 'space-a'), /journal_missing/);
      writeFileSync(journal, saved);
      assert.equal(await bootRecovery(dir, OWNER, 'space-a'), 'reconciled');
      assert.equal(await bootRecovery(dir, OWNER, 'space-a'), 'idle');
    });

    it(`${kind}: a divergent acknowledgement keeps its op_id and proof across restores`, async () => {
      const dir = await tempDir();
      const db = await account(dir);
      const opId = (await use(db, (d) => mutate(d, 'f1', 1)))!;
      const id = await backup(kind, dir);
      const acked = await use(db, async (d) => {
        assert.equal(await mutate(d, 'f1', 2), opId);
        await outbox.markSyncOpInFlight(d, opId);
        const [row] = await ops(d, 'f1');
        await outbox.acknowledgeSyncOp(d, opId, outbox.syncAckProof(row), undefined, 5);
        return (await ops(d, 'f1'))[0];
      });
      for (let round = 0; round < 3; round++) {
        await restore(kind, dir, id);
        await closeGuestDatabaseForTests();
        await use(db, async (d) => {
          const rows = await ops(d, 'f1');
          assert.equal(rows.length, 2);
          const kept = rows.find((row) => row.op_id === opId)!;
          assert.equal(kept.status, 'acked');
          assert.equal(kept.payload, acked.payload);
          assert.equal(kept.digest, acked.digest);
          assert.equal(kept.ack_proof, acked.ack_proof);
          const other = rows.find((row) => row.op_id !== opId)!;
          assert.equal(other.local_revision, 1);
          assert.equal(other.status, 'conflict');
          assert.equal(other.ack_proof, null);
          await assert.rejects(outbox.markSyncOpInFlight(d, other.op_id), /transition_refused/);
          for (const row of await ops(d)) {
            assert.equal(row.digest, await outbox.syncPayloadDigest(row.payload));
            if (row.ack_proof) assert.equal(row.ack_proof, outbox.syncAckProof(row));
          }
          const versions = await outbox.listSyncConflictVersions(d, OWNER, 'folder', 'f1');
          assert.deepEqual(versions.map((v) => v.revision), [1, 2]);
          await validateGuestSnapshot(d, 'space-a', '1', OWNER);
        });
      }
    });

    it(`${kind}: a journal lost after the file journal closed blocks both restarts`, async () => {
      const dir = await tempDir();
      const db = await account(dir);
      const id = await backup(kind, dir);
      await use(db, (d) => mutate(d, 'f1', 1));
      const crashed = child(dir, kind, 'after-file-journal-clear', id);
      assert.equal(crashed.status, 77, crashed.stderr);
      const { root } = paths(dir);
      assert.equal(existsSync(join(root, 'restore.journal.json')), false);
      assert.equal(existsSync(join(root, 'cloud-restore.journal.json')), false);
      const journal = syncReconcileJournalPath(root);
      const saved = readFileSync(journal, 'utf8');
      await createNodeGenerationBackupRuntime().fs.remove(journal);
      const before = readFileSync(db);
      for (let boot = 0; boot < 2; boot++) {
        const resumed = child(dir, kind, 'resume', id);
        assert.notEqual(resumed.status, 0);
        assert.match(resumed.stderr, /sqlitepreview_sync_reconcile_journal_missing/);
        assert.ok(existsSync(syncReconcileObligationPath(db)));
        assert.deepEqual(readFileSync(db), before);
      }
      await assert.rejects(restore(kind, dir, id));
      assert.deepEqual(readFileSync(db), before);
      writeFileSync(journal, saved);
      assert.equal(await bootRecovery(dir, OWNER, 'space-a'), 'reconciled');
      assert.equal(await bootRecovery(dir, OWNER, 'space-a'), 'idle');
      assert.equal(existsSync(syncReconcileObligationPath(db)), false);
    });

    it(`${kind}: entity state describes the restored content and keeps a separate counter`, async () => {
      const dir = await tempDir();
      const db = await account(dir);
      const first = await use(db, async (d) => {
        await mutate(d, 'f1', 1);
        return (await ops(d, 'f1'))[0];
      });
      const id = await backup(kind, dir);
      await use(db, async (d) => {
        await mutate(d, 'f1', 2, { opKind: 'delete' });
        await mutate(d, 'only-local', 4);
      });
      await restore(kind, dir, id);
      await use(db, async (d) => {
        const state = (entity: string) =>
          d.getFirst<{ local_revision: number; revision_counter: number; digest: string | null; deleted: number; base_revision: number }>(
            'SELECT local_revision, revision_counter, digest, deleted, base_revision FROM sync_entity_state WHERE entity_id = ?',
            [entity],
          );
        assert.deepEqual({ ...(await state('f1')) }, {
          local_revision: 1, revision_counter: 2, digest: first.digest, deleted: 0, base_revision: 0,
        });
        assert.deepEqual({ ...(await state('only-local')) }, {
          local_revision: 0, revision_counter: 4, digest: null, deleted: 0, base_revision: 0,
        });
        await mutate(d, 'f1', 1);
        const after = (await state('f1'))!;
        const latest = (await ops(d, 'f1')).at(-1)!;
        assert.equal(after.local_revision, 3);
        assert.equal(after.revision_counter, 3);
        assert.equal(after.digest, latest.digest);
      });
    });

    it(`${kind}: restores a vc5 schema 1 backup into schema 2`, async () => {
      const dir = await tempDir();
      const db = await account(dir);
      await use(db, downgradeToVc5);
      const id = await backup(kind, dir);
      const install = await use(db, async (d) => {
        await openAccountSpace(d, OWNER);
        await outbox.armLocalSyncFoundation(d);
        await mutate(d, 'f1', 1);
        return outbox.readSyncInstallId(d);
      });
      await restore(kind, dir, id);
      await use(db, async (d) => {
        assert.equal((await inspectNativeIdentity(d, OWNER)).schema, '2');
        assert.equal(await outbox.readSyncInstallId(d), install);
        assert.equal(await outbox.isLocalSyncArmed(d), true);
        assert.equal((await ops(d, 'f1'))[0]?.status, 'conflict');
        await mutate(d, 'f2', 1);
        assert.equal((await ops(d, 'f2'))[0]?.seq, 2);
      });
    });

    const steps: Array<[string, 'old' | 'new']> = [
      ['sync-journal-temp', 'old'],
      ['journal-only', 'old'],
      ['captured', 'old'],
      ['active-moved', 'old'],
      ['swapped', 'old'],
      ['before-file-journal-clear', 'new'],
      ['after-file-journal-clear', 'new'],
      ['during-reconcile', 'new'],
      ['reconciled', 'new'],
      ['cleared', 'new'],
    ];
    if (kind === 'cloud') steps.push(['adopted', 'new']);
    for (const [mode, expected] of steps) {
      it(`${kind}: process death at ${mode} leaves the ${expected} state after two restarts`, async () => {
        const dir = await tempDir();
        const db = await account(dir);
        await use(db, (d) => mutate(d, 'f1', 1));
        const id = await backup(kind, dir);
        await use(db, async (d) => {
          await mutate(d, 'f1', 2);
          await mutate(d, 'f2', 1);
        });
        const crashed = child(dir, kind, mode, id);
        assert.equal(crashed.status, 77, crashed.stderr);
        const first = child(dir, kind, 'resume', id);
        assert.equal(first.status, 0, first.stderr);
        const snapshot = await use(db, ops);
        const second = child(dir, kind, 'resume', id);
        assert.equal(second.status, 0, second.stderr);
        assert.equal(second.stdout, 'idle');
        assert.equal(existsSync(syncReconcileJournalPath(paths(dir).root)), false);
        assert.equal(existsSync(syncReconcileObligationPath(db)), false);
        await use(db, async (d) => {
          assert.deepEqual(await ops(d), snapshot);
          const f1 = await ops(d, 'f1');
          if (expected === 'old') {
            assert.deepEqual(f1.map((row) => [row.local_revision, row.status]), [[2, 'pending']]);
            assert.equal((await ops(d, 'f2'))[0]?.status, 'pending');
            assert.equal(await d.getFirst('SELECT 1 FROM sync_checkpoint'), null);
          } else {
            assert.deepEqual(f1.map((row) => row.local_revision).sort(), [1, 2]);
            assert.ok(f1.every((row) => row.status === 'conflict'));
            assert.equal((await ops(d, 'f2'))[0]?.status, 'conflict');
          }
          await mutate(d, 'after', 1);
        });
      });
    }

    it(`${kind}: a full disk while writing the journal keeps the original`, async () => {
      const dir = await tempDir();
      const db = await account(dir);
      const id = await backup(kind, dir);
      await use(db, (d) => mutate(d, 'f1', 1));
      const runtime = createNodeGenerationBackupRuntime();
      const write = runtime.fs.writeText;
      runtime.fs.writeText = async (path, body) => {
        if (path.includes('sync-reconcile')) throw new Error('ENOSPC');
        await write(path, body);
      };
      await assert.rejects(restore(kind, dir, id, runtime));
      assert.equal(existsSync(syncReconcileJournalPath(paths(dir).root)), false);
      await use(db, async (d) => assert.equal((await ops(d, 'f1'))[0]?.status, 'pending'));
    });
  }

  it('local: a failed reconciliation rolls back to the original', async () => {
    const dir = await tempDir();
    const db = await account(dir);
    const id = await backup('local', dir);
    await use(db, (d) => mutate(d, 'f1', 1));
    setSyncReconcileFaultsForTests({
      duringReconcile: () => {
        throw new Error('database or disk is full');
      },
    });
    await assert.rejects(restore('local', dir, id), /sqlitepreview_storage_full/);
    await use(db, async (d) => assert.equal((await ops(d, 'f1'))[0]?.status, 'pending'));
    assert.equal(existsSync(syncReconcileJournalPath(paths(dir).root)), false);
  });

  it('cloud: a failed reconciliation stays closed and resumes at boot', async () => {
    const dir = await tempDir();
    const db = await account(dir);
    const id = await backup('cloud', dir);
    await use(db, (d) => mutate(d, 'f1', 1));
    let reopened = 0;
    bindCloud(dir, createNodeGenerationBackupRuntime(), 'space-a', { reopen: () => reopened++ });
    setSyncReconcileFaultsForTests({
      duringReconcile: () => {
        throw new Error('database or disk is full');
      },
    });
    await assert.rejects(restoreSqliteCloudBackup(id), /sqlite_cloud_restore_pending/);
    assert.equal(reopened, 0);
    setSyncReconcileFaultsForTests(null);
    await assert.rejects(restoreSqliteCloudBackup(id), /sqlite_cloud_restore_pending/);
    assert.equal(await bootRecovery(dir, OWNER, 'space-a'), 'reconciled');
    assert.equal(await bootRecovery(dir, OWNER, 'space-a'), 'idle');
    await use(db, async (d) => assert.equal((await ops(d, 'f1'))[0]?.status, 'conflict'));
  });

  it('refuses an unreadable or foreign reconciliation journal', async () => {
    const dir = await tempDir();
    const db = await account(dir);
    const { root } = paths(dir);
    const runtime = createNodeGenerationBackupRuntime();
    await beginSyncReconcile(runtime, { root, activeDb: db, owner: OWNER, kind: 'local', targetSha256: '' });
    await assert.rejects(resumeSyncReconcileJournal(runtime, root, db, 'guest'), /identity_mismatch/);
    await assert.rejects(resumeSyncReconcileJournal(runtime, root, `${db}x`, OWNER), /identity_mismatch/);
    writeFileSync(syncReconcileJournalPath(root), '{"version":1');
    await assert.rejects(readSyncReconcileJournal(runtime, root), /journal_unreadable/);
    await assert.rejects(resumeSyncReconcileJournal(runtime, root, db, OWNER), /journal_unreadable/);
  });

  it('never creates an empty database and waits for pending file journals', async () => {
    const dir = await tempDir();
    const db = await account(dir);
    const { root } = paths(dir);
    const runtime = createNodeGenerationBackupRuntime();
    await beginSyncReconcile(runtime, { root, activeDb: db, owner: OWNER, kind: 'local', targetSha256: '' });
    writeFileSync(join(root, 'cloud-restore.journal.json'), '{}');
    await assert.rejects(resumeSyncReconcileJournal(runtime, root, db, OWNER), /restore_interrupted/);
    await runtime.fs.remove(join(root, 'cloud-restore.journal.json'));
    await runtime.fs.remove(db);
    await assert.rejects(resumeSyncReconcileJournal(runtime, root, db, OWNER), /database_missing/);
    assert.equal(existsSync(db), false);
    assert.ok(existsSync(syncReconcileJournalPath(root)));
  });

  it('allocates distinct sequences for many divergent operations in one restore', async () => {
    const db = await memoryAccount();
    try {
      for (let i = 0; i < 20; i++) await mutate(db, `e${i}`, 1);
      const saved = await ops(db);
      for (let i = 0; i < 20; i++) await mutate(db, `e${i}`, 2);
      const preserved = await captureSyncStateBeforeRestore(db);
      await db.run('DELETE FROM sync_outbox');
      for (const row of saved) await outbox.insertSyncOp(db, row);
      await reconcileSyncStateAfterRestore(db, preserved);
      const rows = await ops(db);
      assert.equal(rows.length, 40);
      assert.equal(new Set(rows.map((row) => row.seq)).size, 40);
      assert.ok(Number(await readSyncMeta(db, 'next_seq')) > rows.at(-1)!.seq);
    } finally {
      await db.close();
    }
  });

  it('applies the same reconciliation only once', async () => {
    const db = await memoryAccount();
    try {
      await mutate(db, 'a', 1);
      const preserved = await captureSyncStateBeforeRestore(db);
      await db.run('DELETE FROM sync_outbox');
      await reconcileSyncStateAfterRestore(db, preserved);
      const once = await ops(db);
      await reconcileSyncStateAfterRestore(db, preserved);
      assert.deepEqual(await ops(db), once);
      assert.equal(await readSyncMeta(db, 'restore_epoch'), '1');
    } finally {
      await db.close();
    }
  });

  it('renumbers a preserved operation whose sequence is taken by another operation', async () => {
    const db = await memoryAccount();
    try {
      await mutate(db, 'local', 1);
      const preserved = await captureSyncStateBeforeRestore(db);
      await db.run('DELETE FROM sync_outbox');
      await db.run("UPDATE sync_meta SET value = '1' WHERE key = 'next_seq'");
      await mutate(db, 'other', 1);
      await reconcileSyncStateAfterRestore(db, preserved);
      const rows = await ops(db);
      assert.equal(rows.length, 2);
      assert.notEqual(rows[0].seq, rows[1].seq);
      assert.ok(rows.every((row) => row.status === 'conflict'));
      for (let i = 0; i < 3; i++) await mutate(db, `n${i}`, 1);
      assert.equal(new Set((await ops(db)).map((row) => row.seq)).size, 5);
    } finally {
      await db.close();
    }
  });

  it('does not replay acked work or reopen sent work after restore', async () => {
    const db = await memoryAccount();
    try {
      const a = (await mutate(db, 'a', 1))!;
      const b = (await mutate(db, 'b', 1))!;
      await outbox.markSyncOpInFlight(db, a);
      await outbox.acknowledgeSyncOp(db, a, outbox.syncAckProof((await ops(db, 'a'))[0]));
      await outbox.markSyncOpInFlight(db, b);
      const preserved = await captureSyncStateBeforeRestore(db);
      await db.run("UPDATE sync_outbox SET status = 'pending', ack_proof = NULL, attempt_count = 0");
      await db.run("UPDATE sync_meta SET value = '0' WHERE key = 'armed'");
      await reconcileSyncStateAfterRestore(db, preserved);
      assert.equal((await ops(db, 'a'))[0].status, 'acked');
      assert.equal((await ops(db, 'b'))[0].status, 'retry');
      assert.equal(await outbox.isLocalSyncArmed(db), true);
      assert.notEqual(await mutate(db, 'b', 2), b);
      assert.equal((await ops(db, 'b'))[0].local_revision, 1);
    } finally {
      await db.close();
    }
  });

  it('keeps conflicts and tombstones across restore and refuses another owner', async () => {
    const db = await memoryAccount();
    try {
      const c = (await mutate(db, 'c', 1))!;
      await outbox.markSyncOpConflict(db, c, { payload: 'remote', revision: 4 });
      await mutate(db, 'gone', 2, { opKind: 'delete' });
      const preserved = await captureSyncStateBeforeRestore(db);
      await db.run('DELETE FROM sync_conflicts');
      await db.run('DELETE FROM sync_tombstones');
      await db.run("UPDATE sync_outbox SET status = 'pending'");
      await reconcileSyncStateAfterRestore(db, preserved);
      const versions = await outbox.listSyncConflictVersions(db, OWNER, 'folder', 'c');
      assert.ok(versions.some((v) => v.payload === 'remote'));
      assert.equal((await ops(db, 'c'))[0].status, 'conflict');
      assert.ok(await db.getFirst("SELECT 1 FROM sync_tombstones WHERE entity_id = 'gone'"));
      await assert.rejects(reconcileSyncStateAfterRestore(db, { ...preserved, ownerId: 'guest' }), /owner_mismatch/);
      await assert.rejects(reconcileSyncStateAfterRestore(db, { ...preserved, appId: 'dev' }), /app_mismatch/);
    } finally {
      await db.close();
    }
  });
});

describe('Lot 05B outbox lifecycle', () => {
  it('allows only the declared transitions', async () => {
    for (const from of SYNC_OUTBOX_STATUSES) {
      for (const to of SYNC_OUTBOX_STATUSES) {
        assert.equal(outbox.canTransitionSyncStatus(from, to), outbox.SYNC_STATUS_TRANSITIONS[from].includes(to));
      }
    }
    for (const to of ['pending', 'retry', 'in_flight', 'acked'] as const) {
      assert.equal(outbox.canTransitionSyncStatus('conflict', to), false);
    }
    assert.deepEqual(outbox.SYNC_STATUS_TRANSITIONS.acked, []);
    assert.deepEqual(outbox.SYNC_STATUS_TRANSITIONS.blocked, []);
  });

  it('binds acknowledgements to one in-flight operation and its scope', async () => {
    const db = await memoryAccount();
    try {
      const id = (await mutate(db, 'a', 1))!;
      const other = (await mutate(db, 'b', 1))!;
      const [row, second] = await ops(db);
      await assert.rejects(outbox.acknowledgeSyncOp(db, id, outbox.syncAckProof(row)), /transition_refused/);
      await outbox.markSyncOpInFlight(db, id);
      await assert.rejects(outbox.acknowledgeSyncOp(db, id, row.digest), /ack_unproven/);
      await assert.rejects(outbox.acknowledgeSyncOp(db, id, outbox.syncAckProof(second)), /ack_unproven/);
      await assert.rejects(
        outbox.acknowledgeSyncOp(db, id, outbox.syncAckProof(row), { ownerId: 'guest', appId: 'preview' }),
        /owner_mismatch/,
      );
      await assert.rejects(outbox.markSyncOpInFlight(db, other, { ownerId: OWNER, appId: 'dev' }), /app_mismatch/);
      await outbox.acknowledgeSyncOp(db, id, outbox.syncAckProof(row));
      await outbox.acknowledgeSyncOp(db, id, outbox.syncAckProof(row));
      await assert.rejects(outbox.acknowledgeSyncOp(db, id, 'other'), /ack_mismatch/);
      await assert.rejects(outbox.markSyncOpRetry(db, id, 'late'), /transition_refused/);
    } finally {
      await db.close();
    }
  });

  it('never rewrites an operation that was sent', async () => {
    const db = await memoryAccount();
    try {
      const id = (await mutate(db, 'a', 1))!;
      await outbox.markSyncOpInFlight(db, id);
      await outbox.recoverInFlightSyncOps(db, OWNER);
      const next = await mutate(db, 'a', 2);
      assert.notEqual(next, id);
      const rows = await ops(db, 'a');
      assert.equal(rows[0].status, 'retry');
      assert.equal(rows[0].local_revision, 1);
      await assert.rejects(outbox.markSyncOpInFlight(db, next!), /op_held/);
      await db.run("UPDATE sync_outbox SET status = 'pending' WHERE op_id = ?", [id]);
      await db.run('DELETE FROM sync_outbox WHERE op_id = ?', [next]);
      assert.notEqual(await mutate(db, 'a', 3), id);
    } finally {
      await db.close();
    }
  });

  it('holds every later mutation of a conflicted entity', async () => {
    const db = await memoryAccount();
    try {
      const id = (await mutate(db, 'a', 1))!;
      await outbox.markSyncOpInFlight(db, id);
      await mutate(db, 'a', 2);
      await outbox.markSyncOpConflict(db, id, { payload: 'remote', revision: 9 });
      await mutate(db, 'a', 3);
      await mutate(db, 'a', 4);
      const rows = await ops(db, 'a');
      assert.ok(rows.every((row) => row.status === 'conflict'));
      assert.equal(rows.at(-1)!.local_revision, 4);
      assert.equal((await outbox.listPendingSyncOps(db, OWNER)).length, 0);
      await assert.rejects(outbox.markSyncOpInFlight(db, rows.at(-1)!.op_id), /transition_refused/);
      const versions = await outbox.listSyncConflictVersions(db, OWNER, 'folder', 'a');
      assert.deepEqual(versions.map((v) => v.revision), [1, 2, 3, 4, 9]);
    } finally {
      await db.close();
    }
  });

  it('treats recreation of a deleted folder as a conflict and keeps revisions increasing', async () => {
    const db = await memoryAccount();
    try {
      await mutate(db, 'f', 3);
      await mutate(db, 'f', 1, { opKind: 'delete' });
      assert.equal((await ops(db, 'f'))[0].local_revision, 4);
      const again = await mutate(db, 'f', 1, { opKind: 'create' });
      const row = (await ops(db, 'f')).find((op) => op.op_id === again)!;
      assert.equal(row.status, 'conflict');
      assert.equal(row.local_revision, 5);
      assert.ok(await db.getFirst("SELECT 1 FROM sync_tombstones WHERE entity_id = 'f'"));
      await mutate(db, 'g:1', 1, { entityKind: 'annotation', opKind: 'delete' });
      await mutate(db, 'g:1', 1, { entityKind: 'annotation', opKind: 'create' });
      const note = (await ops(db, 'g:1'))[0];
      assert.equal(note.status, 'pending');
      assert.equal(note.local_revision, 2);
    } finally {
      await db.close();
    }
  });

  it('keeps the create kind when coalescing and never reuses pruned sequences', async () => {
    const db = await memoryAccount();
    try {
      const id = (await mutate(db, 'a', 1, { opKind: 'create' }))!;
      await mutate(db, 'a', 2, { opKind: 'rename' });
      const [row] = await ops(db);
      assert.equal(row.op_kind, 'create');
      await outbox.markSyncOpInFlight(db, id);
      await outbox.acknowledgeSyncOp(db, id, outbox.syncAckProof(row));
      assert.equal(await outbox.pruneAckedSyncOps(db, Date.now() + 200 * 86400000), 1);
      await mutate(db, 'b', 1);
      assert.equal((await ops(db))[0].seq, 2);
    } finally {
      await db.close();
    }
  });

  it('prunes only expired acknowledgements and never reuses their sequences', async () => {
    const db = await memoryAccount();
    try {
      const old = (await mutate(db, 'old', 1))!;
      const fresh = (await mutate(db, 'fresh', 1))!;
      await mutate(db, 'pending', 1);
      for (const id of [old, fresh]) {
        await outbox.markSyncOpInFlight(db, id);
        const row = (await ops(db)).find((op) => op.op_id === id)!;
        await outbox.acknowledgeSyncOp(db, id, outbox.syncAckProof(row));
      }
      await db.run('UPDATE sync_outbox SET updated_at = 0 WHERE op_id = ?', [old]);
      assert.equal(await outbox.pruneAckedSyncOps(db), 1);
      assert.deepEqual((await ops(db)).map((op) => op.entity_id), ['fresh', 'pending']);
      assert.equal(await readSyncMeta(db, 'pruned_seq'), '1');
      await assert.rejects(outbox.acknowledgeSyncOp(db, old, 'ack:x'), /op_missing/);
      await mutate(db, 'next', 1);
      assert.equal((await ops(db, 'next'))[0].seq, 4);
    } finally {
      await db.close();
    }
  });

  it('refuses an acknowledgement proof bound to another operation', async () => {
    const db = await memoryAccount();
    try {
      const id = (await mutate(db, 'a', 1))!;
      await outbox.markSyncOpInFlight(db, id);
      await outbox.acknowledgeSyncOp(db, id, outbox.syncAckProof((await ops(db))[0]));
      await db.run("UPDATE sync_outbox SET op_id = 'other'");
      await assert.rejects(readNativeIdentity(db, OWNER), /ack_unproven/);
    } finally {
      await db.close();
    }
  });

  it('expires only tombstones without unresolved work', async () => {
    const db = await memoryAccount();
    try {
      const done = (await mutate(db, 'done', 1, { opKind: 'delete' }))!;
      await outbox.markSyncOpInFlight(db, done);
      await outbox.acknowledgeSyncOp(db, done, outbox.syncAckProof((await ops(db, 'done'))[0]));
      await mutate(db, 'open', 1, { opKind: 'delete' });
      assert.equal(await outbox.pruneSyncTombstones(db, Date.now() + 200 * 86400000), 1);
      assert.ok(await db.getFirst("SELECT 1 FROM sync_tombstones WHERE entity_id = 'open'"));
    } finally {
      await db.close();
    }
  });

  it('refuses mutations from another environment', async () => {
    const db = await memoryAccount();
    try {
      process.env.EXPO_PUBLIC_ANYCHESS_VARIANT = 'development';
      await assert.rejects(mutate(db, 'a', 1), /app_mismatch/);
      await assert.rejects(readNativeIdentity(db, OWNER), /app_mismatch/);
      await assert.rejects(validateGuestSnapshot(db, 'space-a', '1', OWNER), /app_mismatch/);
    } finally {
      delete process.env.EXPO_PUBLIC_ANYCHESS_VARIANT;
      await db.close();
    }
  });
});

describe('Lot 05B schema 2 integration', () => {
  it('classifies every schema 2 table and column in the digest', async () => {
    const db = await memoryAccount();
    try {
      await db.exec('PRAGMA foreign_keys = OFF');
      assert.equal(await sqliteCloudLogicalDigestVersion(db), 2);
      const tables = await db.getAll<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'");
      assert.equal(tables.length, 18);
      let business = 0;
      let technical = 0;
      for (const { name } of tables) {
        const columns = await db.getAll<{ name: string; type: string }>(`PRAGMA table_xinfo("${name}")`);
        const excluded = (SYNC_FOUNDATION_TABLES as readonly string[]).includes(name);
        if (excluded) {
          assert.ok(SQLITE_CLOUD_DIGEST_EXCLUDED[name]?.trim(), name);
          assert.deepEqual(
            columns.map((c) => c.name),
            [...SYNC_FOUNDATION_COLUMNS[name as (typeof SYNC_FOUNDATION_TABLES)[number]]],
          );
        }
        await db.exec(`DELETE FROM "${name}"`);
        await db.exec(`INSERT INTO "${name}" VALUES (${columns.map((c) => (c.type === 'INTEGER' ? '1' : "'a'")).join(',')})`);
        const before = await sqliteCloudLogicalDigest(db);
        assert.ok(before);
        for (const column of columns) {
          const next = column.type === 'INTEGER' ? '2' : "'b'";
          await db.exec(`SAVEPOINT probe; UPDATE "${name}" SET "${column.name}" = ${next}`);
          const after = await sqliteCloudLogicalDigest(db);
          if (excluded) {
            assert.equal(after, before, `${name}.${column.name}`);
            technical++;
          } else {
            assert.notEqual(after, before, `${name}.${column.name}`);
            business++;
          }
          await db.exec('ROLLBACK TO probe; RELEASE probe');
        }
        await db.exec(`SAVEPOINT probe; ALTER TABLE "${name}" ADD COLUMN future TEXT`);
        assert.equal(await sqliteCloudLogicalDigest(db), null, name);
        await db.exec('ROLLBACK TO probe; RELEASE probe');
      }
      assert.equal(business, 92);
      assert.equal(technical, 58);
      await db.exec('SAVEPOINT probe; DROP TABLE sync_checkpoint');
      assert.equal(await sqliteCloudLogicalDigest(db), null);
      await db.exec('ROLLBACK TO probe; RELEASE probe');
      assert.equal(isForeignLogicalDigestVersion({ logicalVersion: 1, logicalDigest: 'a'.repeat(64) }), true);
      assert.equal(isForeignLogicalDigestVersion({}), false);
    } finally {
      await db.close();
    }
  });

  it('records digest version 2 and does not download vc5 copies to compare them', async () => {
    const dir = await tempDir();
    await account(dir);
    const id = await backup('cloud', dir);
    const rows = JSON.parse(readFileSync(paths(dir).remote, 'utf8'));
    assert.equal(rows[0].id, id);
    assert.equal(rows[0].inventory.logicalVersion, 2);
    rows[0].inventory.logicalVersion = 1;
    rows[0].contentSha256 = 'b'.repeat(64);
    rows[0].storagePath = 'missing/old.db';
    writeFileSync(paths(dir).remote, JSON.stringify(rows));
    bindCloud(dir, createNodeGenerationBackupRuntime(), 'space-a');
    assert.equal((await createSqliteCloudBackup()).deduped, false);
  });

  it('does not migrate a foreign vc5 database and keeps the vc5 marker untouched', async () => {
    const dir = await tempDir();
    const dbPath = join(dir, 'guest.db');
    const fs = createNodeSqlitePreviewFs(join(dir, 'markers'));
    const deps = {
      fs,
      databasePresence: async () => (existsSync(dbPath) ? ('present' as const) : ('absent' as const)),
      openDatabase: async () => NodeOpeningsSqlDatabase.open(dbPath),
      createSpaceId: () => 'guest-vc5',
    };
    await openOrCreateGuestSpace(deps);
    await use(dbPath, downgradeToVc5);
    const marker = JSON.stringify({
      spaceId: 'guest-vc5',
      origin: 'native_blank_v1',
      owner: 'guest',
      generation: '1',
      schema: '1',
    });
    await fs.writeText(SQLITE_PREVIEW_VALIDATED_FILE, marker);
    await use(dbPath, async (d) => {
      await assert.rejects(readNativeIdentity(d, OWNER), /unexpected_owner/);
      assert.equal((await inspectNativeIdentity(d)).schema, '1');
    });
    assert.equal((await openOrCreateGuestSpace(deps)).status, 'reopened');
    assert.equal(await fs.readText(SQLITE_PREVIEW_VALIDATED_FILE), marker);
    await use(dbPath, async (d) => assert.equal((await inspectNativeIdentity(d)).schema, '2'));
  });

  it('does not carry guest sync history into an adopted account', async () => {
    const dir = await tempDir();
    const dbPath = join(dir, 'guest.db');
    await openOrCreateGuestSpace({
      fs: createNodeSqlitePreviewFs(join(dir, 'markers')),
      databasePresence: async () => (existsSync(dbPath) ? 'present' : 'absent'),
      openDatabase: async () => NodeOpeningsSqlDatabase.open(dbPath),
      createSpaceId: () => 'guest-adopt',
    });
    await use(dbPath, async (d) => {
      await outbox.armLocalSyncFoundation(d);
      await mutate(d, 'a', 1, { ownerId: 'guest' });
      const install = await outbox.readSyncInstallId(d);
      await adoptGuestDatabaseIntoAccount(d, OWNER);
      assert.equal((await ops(d)).length, 0);
      assert.equal(await outbox.isLocalSyncArmed(d), false);
      assert.notEqual(await outbox.readSyncInstallId(d), install);
    });
  });

  it('refuses foreign sync rows in a snapshot', async () => {
    const db = await memoryAccount();
    try {
      await mutate(db, 'a', 1);
      await db.run("UPDATE sync_outbox SET owner_id = 'guest'");
      await assert.rejects(validateGuestSnapshot(db, 'space-a', '1', OWNER), /sync_foreign_rows/);
      await assert.rejects(readNativeIdentity(db, OWNER), /sync_foreign_rows/);
    } finally {
      await db.close();
    }
  });

  it('records complete library changes and keeps annotation projections consistent', async () => {
    const dir = await tempDir();
    const dbPath = await account(dir);
    setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(dbPath));
    admitGuestAccessForTests({
      status: 'reopened', spaceId: 'space-a', owner: OWNER, origin: 'native_blank_v1',
      generation: '1', reason: null, empty: false,
    });
    const session = publishOwnerSession({ owner: OWNER, spaceId: 'space-a', generation: '1', epoch: 1 });
    const store = createGuestGameLibraryStore(session) as ReturnType<typeof createGuestGameLibraryStore> & {
      updateGameMoveComment(id: string, ply: number, comment: string): Promise<unknown>;
    };
    const folder = await store.createFolder('Un');
    const imported = await store.importPgnText('[Event "x"]\n[Result "*"]\n\n1. d4 {a} d5 *\n', 'x.pgn', { folderId: folder.id });
    const game = imported.imported[0];
    await store.renameGame(game.id, 'Nom');
    await store.updateGameMoveComment(game.id, 1, 'b');
    await store.updateGameMoveComment(game.id, 1, '');
    await store.updateGameMoveComment(game.id, 1, 'c');
    await use(dbPath, async (d) => {
      const [row] = await ops(d, game.id);
      const payload = JSON.parse(row.payload);
      assert.equal(row.op_kind, 'create');
      assert.equal(payload.folderId, folder.id);
      assert.equal(payload.displayName, 'Nom');
      const note = await d.getFirst<{ revision: number }>('SELECT revision FROM game_annotations WHERE game_id = ?', [game.id]);
      const [noteOp] = await ops(d, `${game.id}:1`);
      assert.equal(note?.revision, noteOp.local_revision);
      assert.equal(noteOp.status, 'pending');
      await validateGuestSnapshot(d, 'space-a', '1', OWNER);
      await d.run(`UPDATE game_annotations SET payload_json = '{"ply":1,"comment":"z"}' WHERE game_id = ?`, [game.id]);
      await assert.rejects(validateGuestSnapshot(d, 'space-a', '1', OWNER), /annotation_projection/);
      await d.run(`UPDATE game_annotations SET payload_json = '{"ply":1,"comment":"c"}' WHERE game_id = ?`, [game.id]);
    });
    await store.deleteFolder(folder.id);
    await use(dbPath, async (d) => {
      for (const id of [folder.id, game.id, `${game.id}:1`]) {
        const [row] = await ops(d, id);
        assert.equal(row.op_kind, 'delete', id);
        assert.ok(row.local_revision > 1, id);
      }
    });
    publishOwnerSession({ owner: 'acct-bbbbbbbbbbbb', spaceId: 'space-b', generation: '1', epoch: 2 });
    await assert.rejects(store.createFolder('Deux'), /stale_session/);
    await use(dbPath, async (d) => {
      assert.equal(await d.getFirst("SELECT 1 FROM game_folders WHERE name = 'Deux'"), null);
    });
  });

  it('handles a large outbox through restore reconciliation', async () => {
    const db = await memoryAccount();
    try {
      await db.withTransaction(async (tx) => {
        for (let i = 0; i < 2000; i++) {
          await outbox.recordSyncMutation(tx, {
            ownerId: OWNER, entityKind: 'game', entityId: `g${i}`, opKind: 'create', localRevision: 1, payload: `{"i":${i}}`,
          });
        }
      });
      const preserved = await captureSyncStateBeforeRestore(db);
      await db.run('DELETE FROM sync_outbox');
      await db.run("UPDATE sync_meta SET value = '1' WHERE key = 'next_seq'");
      await reconcileSyncStateAfterRestore(db, preserved);
      const count = await db.getFirst<{ n: number }>("SELECT COUNT(*) AS n FROM sync_outbox WHERE status = 'conflict'");
      assert.equal(count?.n, 2000);
      assert.equal(await readSyncMeta(db, 'next_seq'), '2001');
    } finally {
      await db.close();
    }
  });
});
