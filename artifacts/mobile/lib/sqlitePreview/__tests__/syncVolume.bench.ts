/**
 * Local volume measurements for the sync foundation. Not part of the test suite.
 * node --experimental-strip-types --import ./scripts/register-tsx-loader.mjs lib/sqlitePreview/__tests__/syncVolume.bench.ts
 */
import { mkdtemp, readdir, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NodeOpeningsSqlDatabase } from '../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { createAccountSpace } from '../accountSpace.ts';
import { publishGenerationBackup } from '../generationBackupProtocol.ts';
import { closeGuestDatabaseForTests } from '../guestAccess.ts';
import { restoreGuestGenerationBackup } from '../guestBackupSession.ts';
import { createNodeGenerationBackupRuntime } from '../nodeBackupRuntime.ts';
import * as outbox from '../sync/outbox.ts';
import { beginSyncReconcile, resumeSyncReconcileJournal, syncReconcileJournalPath } from '../sync/restore.ts';
import { blocksRoot } from '../sync/restoreJournal.ts';
import { removeSqlitePreviewTempRoot } from './sqlitePreviewTempRoot.ts';
import { bindLocal, OWNER, paths } from './syncRestoreFixture.ts';

async function treeBytes(path: string): Promise<number> {
  const s = await stat(path).catch(() => null);
  if (!s) return 0;
  if (!s.isDirectory()) return s.size;
  let n = 0;
  for (const f of await readdir(path)) n += await treeBytes(join(path, f));
  return n;
}
const journalSize = async (root: string) => (await treeBytes(syncReconcileJournalPath(root))) + (await treeBytes(blocksRoot(root)));

const ms = async (work: () => Promise<unknown>) => {
  const start = performance.now();
  await work();
  return Math.round(performance.now() - start);
};

async function withDb<T>(path: string, work: (db: NodeOpeningsSqlDatabase) => Promise<T>) {
  const db = NodeOpeningsSqlDatabase.open(path);
  try {
    return await work(db);
  } finally {
    await db.close();
  }
}

async function record(path: string, count: number, revision: number) {
  await withDb(path, (db) =>
    db.withTransaction(async (tx) => {
      for (let i = 0; i < count; i++) {
        await outbox.recordSyncMutation(tx, {
          ownerId: OWNER,
          entityKind: 'game',
          entityId: `game_${i}`,
          opKind: revision === 1 ? 'create' : 'rename',
          localRevision: revision,
          payload: JSON.stringify({ id: `game_${i}`, folderId: 'folder_1', displayName: `Partie ${i} r${revision}`, fingerprint: 'f'.repeat(64) }),
        });
      }
    }),
  );
}

const results = [];
for (const count of [100, 1000, 5000]) {
  const dir = await mkdtemp(join(tmpdir(), 'sync-volume-'));
  const { activeDb, root } = paths(dir);
  const runtime = createNodeGenerationBackupRuntime();
  try {
    await withDb(activeDb, async (db) => {
      await createAccountSpace(db, OWNER, 'space-a');
      await outbox.armLocalSyncFoundation(db);
    });
    const recordMs = await ms(() => record(activeDb, count, 1));
    const manifest = await publishGenerationBackup(runtime, {
      root, sourceDb: activeDb, spaceId: 'space-a', generation: '1', owner: OWNER, id: 'gen-1',
    });
    const coalesceMs = await ms(() => record(activeDb, count, 2));
    const captureMs = await ms(() =>
      beginSyncReconcile(runtime, { root, activeDb, owner: OWNER, kind: 'local', targetSha256: manifest.sha256 }),
    );
    const journalBytes = await journalSize(root);
    await resumeSyncReconcileJournal(runtime, root, activeDb, OWNER);
    const rounds = [];
    for (let round = 1; round <= 3; round++) {
      bindLocal(dir, runtime, OWNER, 'space-a');
      const restoreMs = await ms(() => restoreGuestGenerationBackup('gen-1'));
      await closeGuestDatabaseForTests();
      const counts = await withDb(activeDb, async (db) => ({
        outbox: (await db.getFirst<{ n: number }>('SELECT COUNT(*) AS n FROM sync_outbox'))!.n,
        conflicts: (await db.getFirst<{ n: number }>('SELECT COUNT(*) AS n FROM sync_conflicts'))!.n,
      }));
      await beginSyncReconcile(runtime, { root, activeDb, owner: OWNER, kind: 'local', targetSha256: manifest.sha256 });
      const nextJournalBytes = await journalSize(root);
      await resumeSyncReconcileJournal(runtime, root, activeDb, OWNER);
      rounds.push({ round, restoreMs, ...counts, dbBytes: (await stat(activeDb)).size, nextJournalBytes });
    }
    results.push({ count, recordMs, coalesceMs, captureMs, journalBytes, rounds });
  } finally {
    await removeSqlitePreviewTempRoot(dir);
  }
}
console.log(JSON.stringify(results, null, 2));
process.exit(0);
