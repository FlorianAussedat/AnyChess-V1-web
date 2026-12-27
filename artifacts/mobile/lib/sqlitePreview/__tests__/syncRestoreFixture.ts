import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { NodeOpeningsSqlDatabase } from '../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { resumeInterruptedRestore, type GenerationBackupRuntime } from '../generationBackupProtocol.ts';
import { admitGuestAccessForTests, setGuestDatabaseOpenerForTests } from '../guestAccess.ts';
import { setGuestBackupRebindForTests, setGuestBackupRuntimeForTests } from '../guestBackupSession.ts';
import { createNodeGenerationBackupRuntime } from '../nodeBackupRuntime.ts';
import { ownerIdFromSupabaseUser } from '../remoteOwner.ts';
import { inspectNativeIdentity } from '../schemaGuard.ts';
import type { SqliteCloudBackupMeta, SqliteCloudBackupRemote } from '../sqliteCloudBackupRemote.ts';
import { setSqliteCloudBackupContextForTests } from '../sqliteCloudBackupSession.ts';
import {
  finishCloudRestoreJournal,
  prepareCloudRestoreRecovery,
  resumeInterruptedCloudRestore,
} from '../sqliteCloudRestoreProtocol.ts';
import { resumeSyncReconcileJournal } from '../sync/restore.ts';

export const USER = '01234567-89ab-4def-8123-456789abcdef';
export const OWNER = ownerIdFromSupabaseUser(USER);

export function paths(dir: string) {
  return { activeDb: join(dir, 'live.db'), root: join(dir, 'backups'), remote: join(dir, 'remote.json') };
}

export function fileRemote(dir: string): SqliteCloudBackupRemote {
  const file = paths(dir).remote;
  const load = (): SqliteCloudBackupMeta[] => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : []);
  const object = (path: string) => join(dir, `object-${path.split('/').pop()}`);
  return {
    async list(_user, appId) {
      return load().filter((row) => row.appId === appId);
    },
    async findByDigest(_user, appId, sha) {
      return load().find((row) => row.appId === appId && row.contentSha256 === sha) ?? null;
    },
    async upload(path, bytes) {
      writeFileSync(object(path), bytes);
    },
    async download(path) {
      return new Uint8Array(readFileSync(object(path)));
    },
    async insert(meta) {
      const saved: SqliteCloudBackupMeta = {
        id: meta.id,
        appId: meta.appId,
        owner: meta.owner,
        spaceId: meta.spaceId,
        generation: meta.generation,
        contentSha256: meta.contentSha256,
        byteSize: meta.byteSize,
        createdAtIso: '2026-12-27T00:00:00.000Z',
        inventory: meta.inventory,
        storagePath: meta.storagePath,
      };
      writeFileSync(file, JSON.stringify([...load(), saved]));
      return saved;
    },
  };
}

export function bindLocal(dir: string, runtime: GenerationBackupRuntime, owner: string, spaceId: string) {
  const { activeDb, root } = paths(dir);
  setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(activeDb));
  admitGuestAccessForTests({
    status: 'reopened',
    spaceId,
    owner,
    origin: 'native_blank_v1',
    generation: '1',
    reason: null,
    empty: false,
  });
  setGuestBackupRuntimeForTests({ runtime, root, activeDb });
  setGuestBackupRebindForTests(async () => undefined);
}

export function bindCloud(
  dir: string,
  runtime: GenerationBackupRuntime,
  spaceId: string,
  hooks: { adopt?: () => void; reopen?: () => void } = {},
) {
  const { activeDb, root } = paths(dir);
  setSqliteCloudBackupContextForTests({
    runtime,
    root,
    activeDb,
    appId: 'preview',
    userId: USER,
    owner: OWNER,
    spaceId,
    generation: '1',
    remote: fileRemote(dir),
    closeActive: async () => undefined,
    adoptRestoredSpace: async (adopted) => {
      const db = NodeOpeningsSqlDatabase.open(activeDb);
      try {
        const identity = await inspectNativeIdentity(db, OWNER);
        if (identity.spaceId !== adopted) throw new Error('sqlite_cloud_restore_identity_mismatch');
      } finally {
        await db.close();
      }
      writeFileSync(join(dir, 'space'), adopted);
      hooks.adopt?.();
    },
    reopen: async () => hooks.reopen?.(),
  });
}

/** Same order as boot: cloud file journal, local file journal, then sync reconciliation. */
export async function bootRecovery(dir: string, owner: string, spaceId: string) {
  const { activeDb, root } = paths(dir);
  const runtime = createNodeGenerationBackupRuntime();
  let current = existsSync(join(dir, 'space')) ? readFileSync(join(dir, 'space'), 'utf8') : spaceId;
  if (owner !== 'guest') {
    const identity = { owner, spaceId: current, generation: '1' };
    const journal = await prepareCloudRestoreRecovery(runtime, root, activeDb, identity);
    if (journal && (await resumeInterruptedCloudRestore(runtime, root, identity)) === 'completed') {
      current = journal.backupSpaceId;
      writeFileSync(join(dir, 'space'), current);
      await finishCloudRestoreJournal(runtime, root);
    }
  }
  await runtime.fs.remove(join(root, 'publish.lock'));
  await resumeInterruptedRestore(runtime, root, activeDb, { owner, spaceId: current, generation: '1' });
  return resumeSyncReconcileJournal(runtime, root, activeDb, owner);
}
