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
  sqliteCloudBackupFailure,
  type SqliteCloudAppId,
  type SqliteCloudBackupMeta,
  type SqliteCloudBackupRemote,
} from './sqliteCloudBackupRemote.ts';
import {
  finishCloudRestoreJournal,
  readCloudRestoreJournal,
  restoreVerifiedCloudSnapshot,
  resumeInterruptedCloudRestore,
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
  env?: Record<string, string | undefined>,
): SqliteCloudAppId {
  // Static process.env reads are required so the Preview release bundle inlines them.
  // A dynamic lookup stays empty on device and throws before any cloud request.
  const variant = (
    env
      ? (env.EXPO_PUBLIC_ANYCHESS_VARIANT ?? env.ANYCHESS_VARIANT ?? '')
      : (process.env.EXPO_PUBLIC_ANYCHESS_VARIANT ?? process.env.ANYCHESS_VARIANT ?? '')
  ).toLowerCase();
  const client = (
    env ? (env.EXPO_PUBLIC_APP_CLIENT ?? '') : (process.env.EXPO_PUBLIC_APP_CLIENT ?? '')
  ).toLowerCase();
  if (variant === 'development' || client === 'dev') return 'dev';
  if (variant === 'preview' || client === 'preview') return 'preview';
  throw new SqliteCloudBackupError('sqlite_cloud_backup_app_unknown', 'consultation');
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
  const ensured = await engine.ensureCloudAccessToken();
  if (ensured.status === 'absent') throw new SqliteCloudBackupError('sqlite_cloud_session_absent', 'consultation', { substep: 'session' });
  if (ensured.status === 'expired') throw new SqliteCloudBackupError('sqlite_cloud_session_expired', 'consultation', { substep: 'session' });
  if (ensured.status === 'offline') throw new SqliteCloudBackupError('sqlite_cloud_network_unavailable', 'consultation', { substep: 'session' });
  if (ensured.status !== 'ready') {
    throw new SqliteCloudBackupError('sqlite_cloud_session_refresh_failed', 'consultation', { substep: 'session' });
  }
  const user = engine.getState().user;
  if (!user?.id || user.id.toLowerCase() !== ensured.userId.toLowerCase()) {
    throw new SqliteCloudBackupError('sqlite_cloud_backup_owner_mismatch', 'consultation', { substep: 'session' });
  }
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
    remote: createSupabaseSqliteCloudBackupRemote({
      accessToken: () => getActiveCloudEngine().getAccessToken(),
      ensureSession: () => getActiveCloudEngine().ensureCloudAccessToken(),
      refreshSession: () => getActiveCloudEngine().refreshAccessToken(),
      currentUserId: () => getActiveCloudEngine().getState().user?.id ?? null,
    }),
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

type CloudUploadIntent = {
  id: string;
  sha256: string;
  storagePath: string;
  owner?: string;
  appId?: string;
};

let createFlight: Promise<{ meta: SqliteCloudBackupMeta; deduped: boolean }> | null = null;

async function readUploadIntent(
  runtime: GenerationBackupRuntime,
  intentPath: string,
): Promise<CloudUploadIntent | null> {
  const raw = await runtime.fs.readText(intentPath);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<CloudUploadIntent>;
    if (
      typeof parsed.id !== 'string' ||
      typeof parsed.sha256 !== 'string' ||
      typeof parsed.storagePath !== 'string'
    ) {
      return null;
    }
    return {
      id: parsed.id,
      sha256: parsed.sha256,
      storagePath: parsed.storagePath,
      owner: typeof parsed.owner === 'string' ? parsed.owner : undefined,
      appId: typeof parsed.appId === 'string' ? parsed.appId : undefined,
    };
  } catch {
    return null;
  }
}

async function uploadVerifiedSnapshot(
  current: SqliteCloudBackupContext,
  storagePath: string,
  bytes: Uint8Array,
  sha256: string,
): Promise<void> {
  try {
    await current.remote.upload(storagePath, bytes);
  } catch (error) {
    if (!(error instanceof SqliteCloudBackupError) || error.code !== 'sqlite_cloud_backup_exists') {
      throw error;
    }
  }
  const downloaded = await current.remote.download(storagePath);
  if ((await current.runtime.sha256(downloaded)) !== sha256 || downloaded.byteLength !== bytes.byteLength) {
    throw new SqliteCloudBackupError('sqlite_cloud_backup_integrity', 'validation');
  }
}

function assertSameAccount(current: SqliteCloudBackupContext): void {
  if (injected) return;
  const engine = getActiveCloudEngine();
  const userId = engine.getState().user?.id?.toLowerCase() ?? null;
  const space = admittedGuestSpace();
  if (userId !== current.userId || space?.owner !== current.owner) {
    throw new SqliteCloudBackupError('sqlite_cloud_backup_owner_mismatch', 'consultation', { substep: 'compte' });
  }
}

export async function listSqliteCloudBackups(): Promise<SqliteCloudBackupMeta[]> {
  try {
    const current = await nativeContext();
    requireAccount(current.owner, current.userId);
    const rows = await current.remote.list(current.userId, current.appId);
    assertSameAccount(current);
    return rows.filter((row) => row.owner === current.owner && row.appId === current.appId);
  } catch (error) {
    throw sqliteCloudBackupFailure(error, 'consultation', 'liste');
  }
}

export async function createSqliteCloudBackup(): Promise<{ meta: SqliteCloudBackupMeta; deduped: boolean }> {
  if (createFlight) return createFlight;
  const work = createSqliteCloudBackupOnce().finally(() => {
    createFlight = null;
  });
  createFlight = work;
  return work;
}

async function createSqliteCloudBackupOnce(): Promise<{ meta: SqliteCloudBackupMeta; deduped: boolean }> {
  let current: SqliteCloudBackupContext;
  try {
    current = injected ?? (await nativeContext());
    requireAccount(current.owner, current.userId);
    if (!injected) await createGuestGenerationBackup();
  } catch (error) {
    throw sqliteCloudBackupFailure(error, 'preparation', 'session');
  }

  let snapshotPath = '';
  let step: 'preparation' | 'consultation' | 'transfert' | 'validation' = 'preparation';
  let substep = 'archive';
  try {
    await current.runtime.fs.mkdir(current.root);
    snapshotPath = joinBackupPath(current.root, `cloud-upload-${Date.now()}.db`);
    substep = 'snapshot';
    await current.runtime.snapshotSource(current.activeDb, snapshotPath);
    substep = 'validation_snapshot';
    await current.runtime.validateSnapshot(snapshotPath, current.spaceId, current.generation, current.owner);
    substep = 'lecture';
    const bytes = await current.runtime.fs.readBytes(snapshotPath);
    if (bytes.byteLength === 0 || bytes.byteLength > SQLITE_CLOUD_BACKUP_MAX_BYTES) {
      throw new SqliteCloudBackupError('sqlite_cloud_backup_too_large', 'preparation', { substep: 'taille' });
    }
    substep = 'empreinte';
    const sha256 = await current.runtime.sha256(bytes);
    const intentPath = joinBackupPath(current.root, 'cloud-upload.intent.json');
    step = 'consultation';
    substep = 'empreinte';
    const existing = await current.remote.findByDigest(current.userId, current.appId, sha256);
    assertSameAccount(current);
    if (existing) {
      if (existing.owner !== current.owner || existing.appId !== current.appId) {
        throw new SqliteCloudBackupError('sqlite_cloud_backup_owner_mismatch', 'consultation', { substep: 'empreinte' });
      }
      await current.runtime.fs.remove(intentPath).catch(() => undefined);
      return { meta: existing, deduped: true };
    }

    step = 'preparation';
    substep = 'intention';
    const resumed = await readUploadIntent(current.runtime, intentPath);
    const resumeSame =
      resumed?.sha256 === sha256 &&
      resumed.storagePath === `${current.userId}/${current.appId}/${resumed.id}.db` &&
      (!resumed.owner || resumed.owner === current.owner) &&
      (!resumed.appId || resumed.appId === current.appId);
    substep = 'identifiant';
    const id = resumeSame
      ? resumed.id
      : `${await randomBackupHex(4)}-${await randomBackupHex(2)}-${await randomBackupHex(2)}-${await randomBackupHex(2)}-${await randomBackupHex(6)}`;
    const storagePath = resumeSame ? resumed.storagePath : `${current.userId}/${current.appId}/${id}.db`;
    substep = 'intention';
    await current.runtime.fs.writeText(
      intentPath,
      JSON.stringify({ id, sha256, storagePath, owner: current.owner, appId: current.appId, phase: 'uploading' }),
    );
    step = 'transfert';
    substep = 'envoi';
    await uploadVerifiedSnapshot(current, storagePath, bytes, sha256);
    assertSameAccount(current);
    step = 'validation';
    substep = 'metadonnees';
    let meta: SqliteCloudBackupMeta;
    try {
      meta = await current.remote.insert({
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
    } catch (error) {
      if (!(error instanceof SqliteCloudBackupError) || error.code !== 'sqlite_cloud_backup_duplicate') {
        throw sqliteCloudBackupFailure(error, 'validation', 'metadonnees');
      }
      const recovered = await current.remote.findByDigest(current.userId, current.appId, sha256);
      if (!recovered || recovered.owner !== current.owner || recovered.appId !== current.appId) {
        throw sqliteCloudBackupFailure(error, 'validation', 'metadonnees');
      }
      meta = recovered;
    }
    assertSameAccount(current);
    await current.runtime.fs.remove(intentPath).catch(() => undefined);
    return { meta, deduped: false };
  } catch (error) {
    throw sqliteCloudBackupFailure(error, step, substep);
  } finally {
    if (snapshotPath) await current.runtime.fs.remove(snapshotPath).catch(() => undefined);
  }
}

export async function restoreSqliteCloudBackup(backupId: string): Promise<SqliteCloudBackupMeta> {
  try {
    const current = injected ?? (await nativeContext());
    requireAccount(current.owner, current.userId);
    const listed = await current.remote.list(current.userId, current.appId);
    const meta = listed.find((row) => row.id === backupId);
    if (!meta) throw new SqliteCloudBackupError('sqlite_cloud_backup_missing', 'consultation');
    if (meta.appId !== current.appId) throw new SqliteCloudBackupError('sqlite_cloud_backup_other_app', 'consultation');
    if (meta.owner !== current.owner) throw new SqliteCloudBackupError('sqlite_cloud_backup_owner_mismatch', 'consultation');
    if (meta.generation !== current.generation) {
      throw new SqliteCloudBackupError('sqlite_cloud_restore_generation_mismatch', 'consultation');
    }

    const bytes = await current.remote.download(meta.storagePath);
    assertSameAccount(current);
    if (bytes.byteLength !== meta.byteSize) throw new SqliteCloudBackupError('sqlite_cloud_backup_integrity', 'validation');
    if ((await current.runtime.sha256(bytes)) !== meta.contentSha256) {
      throw new SqliteCloudBackupError('sqlite_cloud_backup_integrity', 'validation');
    }

    if (!injected) await createGuestGenerationBackup();
    assertSameAccount(current);
    await current.closeActive();
    const identity = { owner: current.owner, spaceId: current.spaceId, generation: current.generation };
    try {
      const pending = await readCloudRestoreJournal(current.runtime, current.root);
      if (pending) {
        const resumed = await resumeInterruptedCloudRestore(current.runtime, current.root, identity);
        if (resumed === 'completed') {
          await current.adoptRestoredSpace(pending.backupSpaceId);
          await finishCloudRestoreJournal(current.runtime, current.root);
        }
      }
      await restoreVerifiedCloudSnapshot(current.runtime, {
        root: current.root,
        activeDb: current.activeDb,
        bytes,
        sha256: meta.contentSha256,
        current: identity,
        backup: { owner: meta.owner, spaceId: meta.spaceId, generation: meta.generation },
      });
      await current.adoptRestoredSpace(meta.spaceId);
      await finishCloudRestoreJournal(current.runtime, current.root);
      await current.reopen();
      return meta;
    } catch (error) {
      try {
        const pending = await readCloudRestoreJournal(current.runtime, current.root);
        if (pending) await resumeInterruptedCloudRestore(current.runtime, current.root, identity);
      } catch {
        // Keep the original failure. The journal stays until the original file is back.
      }
      if (await current.runtime.fs.exists(current.activeDb)) {
        await current.reopen().catch(() => undefined);
      }
      throw sqliteCloudBackupFailure(error, 'restauration');
    }
  } catch (error) {
    throw sqliteCloudBackupFailure(error, 'restauration');
  }
}
