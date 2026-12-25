/**
 * Cloud copies of the admitted SQLite owner database.
 * Business sync stays closed. Preview and Dev never share a backup.
 */
import { getActiveCloudEngine } from '../cloud/cloudStore.ts';
import { admittedGuestSpace } from './guestAccess.ts';
import { ownerIdFromSupabaseUser, supabaseUserIdFromOwner } from './remoteOwner.ts';
import { randomBackupHex } from './backupDigest.ts';
import { joinBackupPath } from './backupFs.ts';
import type { GenerationBackupRuntime } from './generationBackupProtocol.ts';
import { createGuestGenerationBackup } from './guestBackupSession.ts';
import {
  SQLITE_CLOUD_BACKUP_MAX_BYTES,
  SqliteCloudBackupError,
  createSupabaseSqliteCloudBackupRemote,
  type SqliteCloudAppId,
  type SqliteCloudBackupMeta,
  type SqliteCloudBackupRemote,
} from './sqliteCloudBackupRemote.ts';
import {
  finishCloudRestoreJournal,
  restoreVerifiedCloudSnapshot,
} from './sqliteCloudRestoreProtocol.ts';

export type SqliteCloudBackupContext = {
  runtime: GenerationBackupRuntime;
  root: string;
  activeDb: string;
  appId: SqliteCloudAppId;
  userId: string;
  owner: string;
  spaceId: string;
  generation: string;
  remote: SqliteCloudBackupRemote;
  closeActive: () => Promise<void>;
  adoptRestoredSpace: (spaceId: string) => Promise<void>;
  reopen: () => Promise<void>;
};

let injected: SqliteCloudBackupContext | null = null;

export function setSqliteCloudBackupContextForTests(context: SqliteCloudBackupContext | null): void {
  injected = context;
}

export function sqliteCloudAppIdFromEnv(
  env: Record<string, string | undefined> = process.env,
): SqliteCloudAppId {
  const variant = (env.EXPO_PUBLIC_ANYCHESS_VARIANT ?? env.ANYCHESS_VARIANT ?? '').toLowerCase();
  const client = (env.EXPO_PUBLIC_APP_CLIENT ?? '').toLowerCase();
  if (variant === 'development' || client === 'dev') return 'dev';
  if (variant === 'preview' || client === 'preview') return 'preview';
  throw new SqliteCloudBackupError('sqlite_cloud_backup_app_unknown');
}

function requireAccount(owner: string, userId: string): void {
  if (!owner.startsWith('acct-')) throw new SqliteCloudBackupError('sqlite_cloud_backup_guest_refused');
  if (ownerIdFromSupabaseUser(userId) !== owner) {
    throw new SqliteCloudBackupError('sqlite_cloud_backup_owner_mismatch');
  }
  if (supabaseUserIdFromOwner(owner) !== userId.toLowerCase()) {
    throw new SqliteCloudBackupError('sqlite_cloud_backup_owner_mismatch');
  }
}

async function nativeContext(): Promise<SqliteCloudBackupContext> {
  if (injected) return injected;
  const engine = getActiveCloudEngine();
  const user = engine.getState().user;
  const token = engine.getAccessToken();
  if (!user?.id || !token) throw new SqliteCloudBackupError('sqlite_cloud_backup_not_signed_in');
  const space = admittedGuestSpace();
  if (!space?.owner || !space.spaceId || !space.generation || space.status === 'protected') {
    throw new SqliteCloudBackupError(space?.reason ?? 'sqlitepreview_protected');
  }
  requireAccount(space.owner, user.id);
  const owner = space.owner;
  const native = await import('./nativeBackupRuntime.ts');
  return {
    runtime: native.createNativeGenerationBackupRuntime(),
    root: await native.nativeOwnerBackupRoot(owner),
    activeDb: await native.nativeOwnerDatabasePath(owner),
    appId: sqliteCloudAppIdFromEnv(),
    userId: user.id.toLowerCase(),
    owner: space.owner,
    spaceId: space.spaceId,
    generation: space.generation,
    remote: createSupabaseSqliteCloudBackupRemote({ accessToken: () => getActiveCloudEngine().getAccessToken() }),
    closeActive: async () => {
      const access = await import('./guestAccess.ts');
      await access.beginGuestDatabaseRestore();
    },
    adoptRestoredSpace: async (spaceId) => {
      const session = await import('./nativeAccountSession.ts');
      await session.adoptRestoredNativeAccountSpace(owner, spaceId);
    },
    reopen: async () => {
      const access = await import('./guestAccess.ts');
      access.endGuestDatabaseRestore();
      const bind = await import('./bindGuestProductStorage.ts');
      const rebound = await bind.bindGuestProductStorage({ force: true });
      if (rebound.status === 'protected' || !rebound.spaceId) {
        throw new SqliteCloudBackupError(rebound.reason ?? 'sqlitepreview_protected');
      }
      const reload = await import('./reloadGuestStoresAfterRestore.ts');
      await reload.reloadGuestStoresAfterRestore();
    },
  };
}

export async function listSqliteCloudBackups(): Promise<SqliteCloudBackupMeta[]> {
  const current = await nativeContext();
  requireAccount(current.owner, current.userId);
  const rows = await current.remote.list(current.userId, current.appId);
  return rows.filter((row) => row.owner === current.owner && row.appId === current.appId);
}

export async function createSqliteCloudBackup(): Promise<{ meta: SqliteCloudBackupMeta; deduped: boolean }> {
  const current = injected ?? (await nativeContext());
  requireAccount(current.owner, current.userId);
  if (!injected) await createGuestGenerationBackup();

  await current.runtime.fs.mkdir(current.root);
  const snapshotPath = joinBackupPath(current.root, `cloud-upload-${Date.now()}.db`);
  await current.runtime.snapshotSource(current.activeDb, snapshotPath);
  try {
    await current.runtime.validateSnapshot(snapshotPath, current.spaceId, current.generation, current.owner);
    const bytes = await current.runtime.fs.readBytes(snapshotPath);
    if (bytes.byteLength === 0 || bytes.byteLength > SQLITE_CLOUD_BACKUP_MAX_BYTES) {
      throw new SqliteCloudBackupError('sqlite_cloud_backup_too_large');
    }
    const sha256 = await current.runtime.sha256(bytes);
    const existing = await current.remote.findByDigest(current.userId, current.appId, sha256);
    if (existing) {
      if (existing.owner !== current.owner || existing.appId !== current.appId) {
        throw new SqliteCloudBackupError('sqlite_cloud_backup_owner_mismatch');
      }
      return { meta: existing, deduped: true };
    }

    const id = `${await randomBackupHex(4)}-${await randomBackupHex(2)}-${await randomBackupHex(2)}-${await randomBackupHex(2)}-${await randomBackupHex(6)}`;
    const storagePath = `${current.userId}/${current.appId}/${id}.db`;
    const intentPath = joinBackupPath(current.root, 'cloud-upload.intent.json');
    await current.runtime.fs.writeText(
      intentPath,
      JSON.stringify({ id, sha256, storagePath, phase: 'uploading' }),
    );
    try {
      await current.remote.upload(storagePath, bytes);
      const downloaded = await current.remote.download(storagePath);
      if ((await current.runtime.sha256(downloaded)) !== sha256 || downloaded.byteLength !== bytes.byteLength) {
        throw new SqliteCloudBackupError('sqlite_cloud_backup_integrity');
      }
      const meta = await current.remote.insert({
        id,
        userId: current.userId,
        appId: current.appId,
        owner: current.owner,
        spaceId: current.spaceId,
        generation: current.generation,
        contentSha256: sha256,
        byteSize: bytes.byteLength,
        inventory: {},
        storagePath,
      });
      await current.runtime.fs.remove(intentPath);
      return { meta, deduped: false };
    } catch (error) {
      throw error;
    }
  } finally {
    await current.runtime.fs.remove(snapshotPath);
  }
}

export async function restoreSqliteCloudBackup(backupId: string): Promise<SqliteCloudBackupMeta> {
  const current = injected ?? (await nativeContext());
  requireAccount(current.owner, current.userId);
  const listed = await current.remote.list(current.userId, current.appId);
  const meta = listed.find((row) => row.id === backupId);
  if (!meta) throw new SqliteCloudBackupError('sqlite_cloud_backup_missing');
  if (meta.appId !== current.appId) throw new SqliteCloudBackupError('sqlite_cloud_backup_other_app');
  if (meta.owner !== current.owner) throw new SqliteCloudBackupError('sqlite_cloud_backup_owner_mismatch');
  if (meta.generation !== current.generation) {
    throw new SqliteCloudBackupError('sqlite_cloud_restore_generation_mismatch');
  }

  const bytes = await current.remote.download(meta.storagePath);
  if (bytes.byteLength !== meta.byteSize) throw new SqliteCloudBackupError('sqlite_cloud_backup_integrity');
  if ((await current.runtime.sha256(bytes)) !== meta.contentSha256) {
    throw new SqliteCloudBackupError('sqlite_cloud_backup_integrity');
  }

  if (!injected) await createGuestGenerationBackup();
  await current.closeActive();
  try {
    await restoreVerifiedCloudSnapshot(current.runtime, {
      root: current.root,
      activeDb: current.activeDb,
      bytes,
      sha256: meta.contentSha256,
      current: { owner: current.owner, spaceId: current.spaceId, generation: current.generation },
      backup: { owner: meta.owner, spaceId: meta.spaceId, generation: meta.generation },
    });
    await current.adoptRestoredSpace(meta.spaceId);
    await finishCloudRestoreJournal(current.runtime, current.root);
    await current.reopen();
    return meta;
  } catch (error) {
    await current.reopen().catch(() => undefined);
    throw error;
  }
}
