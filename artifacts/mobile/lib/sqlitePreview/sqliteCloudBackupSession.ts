/**
 * Cloud copies of the admitted SQLite owner database.
 * Business sync stays closed. Preview and Dev never share a backup.
 */
import { getActiveCloudEngine } from '../cloud/cloudStore.ts';
import { admittedGuestSpace } from './guestAccess.ts';
import { ownerIdFromSupabaseUser, supabaseUserIdFromOwner } from './remoteOwner.ts';
import { randomBackupHex } from './backupDigest.ts';
import {
  isForeignLogicalDigestVersion,
  logicalDigestFromInventory,
  SQLITE_CLOUD_LOGICAL_DIGEST_VERSION,
} from './sqliteCloudLogicalDigest.ts';
import { syncAppIdFromEnv } from './sync/appId.ts';
import { beginSyncReconcile, resumeSyncReconcileJournal, syncReconcilePending, withSyncRestore } from './sync/restore.ts';
import {
  beginCloudOperationJournal,
  finishCloudOperationJournal,
  noteCloudOperationStep,
  readCloudOperationJournal,
  type SqliteCloudOperationJournal,
} from './sqliteCloudOperationJournal.ts';
import { joinBackupPath } from './backupFs.ts';
import { canStream, fileDigest } from './backupStream.ts';
import {
  assembleSegments, buildSegmentManifest, isSegmented, manifestBytes, parseSegmentManifest, SEGMENT_FORMAT, SEGMENT_VERSION,
  repairSegments, uploadSegments, type SegmentManifest,
} from './sqliteCloudSegments.ts';
import { unresolvedSyncDigest } from './sync/unresolvedDigest.ts';
import type { GenerationBackupRuntime } from './generationBackupProtocol.ts';
import { createGuestGenerationBackup } from './guestBackupSession.ts';
import {
  SQLITE_CLOUD_BACKUP_MAX_BYTES,
  SqliteCloudBackupError,
  createSupabaseSqliteCloudBackupRemote,
  isMissingObject,
  sqliteCloudBackupFailure,
  type SqliteCloudAppId,
  type SqliteCloudBackupMeta,
  type SqliteCloudBackupRemote,
} from './sqliteCloudBackupRemote.ts';
import {
  finishCloudRestoreJournal,
  readCloudRestoreJournal,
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

let createFlight: { key: string; promise: Promise<{ meta: SqliteCloudBackupMeta; deduped: boolean }> } | null = null;
let operationLock: Promise<void> = Promise.resolve();

async function withCloudOperationLock<T>(work: () => Promise<T>): Promise<T> {
  let release: () => void = () => undefined;
  const previous = operationLock;
  operationLock = new Promise<void>((resolve) => {
    release = resolve;
  });
  await previous;
  try {
    return await work();
  } finally {
    release();
  }
}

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

// Verify only the matching object. Legacy candidates already undergo this read.
async function verifyDuplicate(current: SqliteCloudBackupContext, row: SqliteCloudBackupMeta) {
  if (row.owner !== current.owner || row.appId !== current.appId) {
    throw new SqliteCloudBackupError('sqlite_cloud_backup_owner_mismatch', 'validation');
  }
  const bytes = await current.remote.download(row.storagePath);
  if (bytes.byteLength !== row.byteSize || await current.runtime.sha256(bytes) !== row.contentSha256) {
    throw new SqliteCloudBackupError('sqlite_cloud_backup_integrity', 'validation');
  }
  if (isSegmented(row.inventory)) {
    const manifest = parseSegmentManifest(bytes, current.owner, current.appId);
    await assembleSegments(current.runtime, current.remote, `${current.userId}/${current.appId}`, manifest);
  }
  return row;
}

type Candidate = { sha256: string; bytes: Uint8Array; manifest: SegmentManifest | null; path: string };

/**
 * Verifies a duplicate. An object that storage reports missing is uploaded again
 * when the candidate holds the same bytes. Returns null when it cannot be rebuilt.
 */
async function usableDuplicate(current: SqliteCloudBackupContext, row: SqliteCloudBackupMeta, c: Candidate): Promise<SqliteCloudBackupMeta | null> {
  if (row.owner !== current.owner || row.appId !== current.appId) {
    throw new SqliteCloudBackupError('sqlite_cloud_backup_owner_mismatch', 'validation');
  }
  let bytes: Uint8Array;
  try {
    bytes = await current.remote.download(row.storagePath);
  } catch (error) {
    if (!isMissingObject(error)) throw error;
    if (row.contentSha256 !== c.sha256 || row.byteSize !== c.bytes.byteLength || row.storagePath !== `${current.userId}/${current.appId}/${row.id}.db`) return null;
    assertSameAccount(current);
    await uploadVerifiedSnapshot(current, row.storagePath, c.bytes, c.sha256);
    bytes = c.bytes;
  }
  if (bytes.byteLength !== row.byteSize || await current.runtime.sha256(bytes) !== row.contentSha256) {
    throw new SqliteCloudBackupError('sqlite_cloud_backup_integrity', 'validation');
  }
  if (isSegmented(row.inventory)) {
    const manifest = parseSegmentManifest(bytes, current.owner, current.appId);
    const prefix = `${current.userId}/${current.appId}`;
    try {
      await assembleSegments(current.runtime, current.remote, prefix, manifest);
    } catch (error) {
      if (!isMissingObject(error)) throw error;
      if (!(await repairSegments(current.runtime, current.remote, prefix, manifest, c.path, c.manifest, () => assertSameAccount(current)))) return null;
      await assembleSegments(current.runtime, current.remote, prefix, manifest);
    }
  }
  return row;
}

async function findDuplicateBackup(
  current: SqliteCloudBackupContext,
  candidate: Candidate,
  logicalDigest: string | null,
  unresolved: string | null = null,
): Promise<SqliteCloudBackupMeta | null> {
  const { sha256, path: snapshotPath } = candidate;
  const physical = await current.remote.findByDigest(current.userId, current.appId, sha256);
  if (physical) {
    const usable = await usableDuplicate(current, physical, candidate);
    // The same digest cannot be registered twice, so an irreparable copy is reported.
    if (!usable) throw new SqliteCloudBackupError('sqlite_cloud_backup_integrity', 'validation', { substep: 'reparation' });
    return usable;
  }
  if (!logicalDigest) return null;
  const listed = await current.remote.list(current.userId, current.appId);
  const owned = listed.filter(row => row.owner === current.owner && row.appId === current.appId);
  // A copy with the same business content but other unresolved sync work is not a duplicate.
  for (const match of owned) {
    if (logicalDigestFromInventory(match.inventory) !== logicalDigest || (match.inventory.syncDigest ?? null) !== unresolved) continue;
    const usable = await usableDuplicate(current, match, candidate);
    if (usable) return usable;
  }
  for (const row of owned) {
    if (logicalDigestFromInventory(row.inventory) || !current.runtime.logicalDigest || unresolved || isSegmented(row.inventory)) continue;
    if (isForeignLogicalDigestVersion(row.inventory)) continue;
    try {
      const bytes = await current.remote.download(row.storagePath);
      if (bytes.byteLength !== row.byteSize || (await current.runtime.sha256(bytes)) !== row.contentSha256) continue;
      const legacyPath = `${snapshotPath}.legacy-${row.id}.db`;
      try {
        await current.runtime.fs.writeExclusive(legacyPath, bytes);
        const legacyDigest = await current.runtime.logicalDigest(legacyPath);
        if (legacyDigest === logicalDigest) return row;
      } finally {
        await current.runtime.fs.remove(legacyPath).catch(() => undefined);
      }
    } catch {
      // A legacy copy that cannot be compared is not treated as identical.
    }
  }
  return null;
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
  const key = injected
    ? `${injected.owner}:${injected.appId}:${injected.userId}`
    : `${getActiveCloudEngine().getState().user?.id ?? 'absent'}:${admittedGuestSpace()?.owner ?? 'absent'}`;
  while (createFlight) {
    if (createFlight.key === key) return createFlight.promise;
    await createFlight.promise.catch(() => undefined);
  }
  const promise = withCloudOperationLock(() => createSqliteCloudBackupOnce(key)).finally(() => {
    if (createFlight?.promise === promise) createFlight = null;
  });
  createFlight = { key, promise };
  return promise;
}

async function createSqliteCloudBackupOnce(startedKey: string): Promise<{ meta: SqliteCloudBackupMeta; deduped: boolean }> {
  let current: SqliteCloudBackupContext;
  try {
    current = injected ?? (await nativeContext());
    const currentKey = injected
      ? `${current.owner}:${current.appId}:${current.userId}`
      : `${current.userId}:${current.owner}`;
    if (startedKey !== currentKey) {
      throw new SqliteCloudBackupError('sqlite_cloud_backup_owner_mismatch', 'preparation', { substep: 'compte' });
    }
    requireAccount(current.owner, current.userId);
    if (!injected) await createGuestGenerationBackup();
  } catch (error) {
    throw sqliteCloudBackupFailure(error, 'preparation', 'session');
  }

  let snapshotPath = '';
  let step: 'preparation' | 'consultation' | 'transfert' | 'validation' = 'preparation';
  let substep = 'archive';
  try {
    await beginCloudOperationJournal(current.runtime.fs, current.root, 'create', 'preparation');
    await current.runtime.fs.mkdir(current.root);
    // Upload snapshots are private to this serialized operation.
    for (const name of (await current.runtime.fs.listDir?.(current.root)) ?? []) {
      if (/^cloud-upload-\d+\.db(\.legacy-[^/]+\.db)?(-wal|-shm|-journal)?$/.test(name)) await current.runtime.fs.remove(joinBackupPath(current.root, name));
    }
    snapshotPath = joinBackupPath(current.root, `cloud-upload-${Date.now()}.db`);
    substep = 'snapshot';
    await current.runtime.snapshotSource(current.activeDb, snapshotPath);
    substep = 'validation_snapshot';
    await current.runtime.validateSnapshot(snapshotPath, current.spaceId, current.generation, current.owner);
    substep = 'lecture';
    let manifest: SegmentManifest | null = null;
    let bytes: Uint8Array;
    if (canStream(current.runtime) && (await current.runtime.fs.size!(snapshotPath)) > SQLITE_CLOUD_BACKUP_MAX_BYTES) {
      substep = 'segments';
      manifest = await buildSegmentManifest(current.runtime, snapshotPath, current.owner, current.appId);
      bytes = manifestBytes(manifest);
    } else {
      bytes = await current.runtime.fs.readBytes(snapshotPath);
    }
    if (bytes.byteLength === 0 || bytes.byteLength > SQLITE_CLOUD_BACKUP_MAX_BYTES) {
      throw new SqliteCloudBackupError('sqlite_cloud_backup_too_large', 'preparation', { substep: 'taille' });
    }
    substep = 'empreinte';
    const sha256 = await current.runtime.sha256(bytes);
    const digestVersion = current.runtime.logicalDigestVersion
      ? await current.runtime.logicalDigestVersion(snapshotPath)
      : SQLITE_CLOUD_LOGICAL_DIGEST_VERSION;
    const logicalDigest =
      current.runtime.logicalDigest && digestVersion === SQLITE_CLOUD_LOGICAL_DIGEST_VERSION
        ? await current.runtime.logicalDigest(snapshotPath)
        : null;
    let unresolved: string | null = null;
    if (logicalDigest && current.runtime.openDatabase) {
      const db = await current.runtime.openDatabase(snapshotPath);
      try { unresolved = await unresolvedSyncDigest(db); } finally { await db.close(); }
    }
    const intentPath = joinBackupPath(current.root, 'cloud-upload.intent.json');
    step = 'consultation';
    substep = 'empreinte';
    await noteCloudOperationStep(current.runtime.fs, current.root, 'consultation');
    const candidate: Candidate = { sha256, bytes, manifest, path: snapshotPath };
    const existing = await findDuplicateBackup(current, candidate, logicalDigest, unresolved);
    assertSameAccount(current);
    if (existing) {
      if (existing.owner !== current.owner || existing.appId !== current.appId) {
        throw new SqliteCloudBackupError('sqlite_cloud_backup_owner_mismatch', 'consultation', { substep: 'empreinte' });
      }
      await current.runtime.fs.remove(intentPath).catch(() => undefined);
      await finishCloudOperationJournal(current.runtime.fs, current.root, null);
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
    if (manifest) {
      substep = 'segments';
      await uploadSegments(current.runtime, current.remote, `${current.userId}/${current.appId}`, snapshotPath, manifest, () => assertSameAccount(current));
      substep = 'envoi';
    }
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
        inventory: {
          ...(logicalDigest ? { logicalVersion: SQLITE_CLOUD_LOGICAL_DIGEST_VERSION, logicalDigest } : {}),
          ...(unresolved ? { syncDigest: unresolved } : {}),
          ...(manifest ? { format: SEGMENT_FORMAT, formatVersion: SEGMENT_VERSION, snapshotSha256: manifest.sha256, snapshotBytes: manifest.bytes,
            storedBytes: manifest.segments.reduce((n, s) => n + s.storedBytes, 0) } : {}),
        },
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
      meta = (await usableDuplicate(current, recovered, candidate)) ?? (await verifyDuplicate(current, recovered));
    }
    assertSameAccount(current);
    await current.runtime.fs.remove(intentPath).catch(() => undefined);
    await finishCloudOperationJournal(current.runtime.fs, current.root, null);
    return { meta, deduped: false };
  } catch (error) {
    const failure = sqliteCloudBackupFailure(error, step, substep);
    await finishCloudOperationJournal(current.runtime.fs, current.root, failure.code);
    throw failure;
  } finally {
    if (snapshotPath) for (const suffix of ['', '-wal', '-shm', '-journal']) await current.runtime.fs.remove(snapshotPath + suffix).catch(() => undefined);
  }
}

export async function restoreSqliteCloudBackup(backupId: string): Promise<SqliteCloudBackupMeta> {
  return withCloudOperationLock(() => restoreSqliteCloudBackupOnce(backupId));
}

async function restoreSqliteCloudBackupOnce(backupId: string): Promise<SqliteCloudBackupMeta> {
  let operation: SqliteCloudBackupContext | undefined;
  let assembled: { runtime: GenerationBackupRuntime; path: string } | undefined;
  try {
    const current = injected ?? (await nativeContext());
    requireAccount(current.owner, current.userId);
    operation = current;
    await beginCloudOperationJournal(current.runtime.fs, current.root, 'restore', 'consultation');
    const listed = await current.remote.list(current.userId, current.appId);
    const meta = listed.find((row) => row.id === backupId);
    if (!meta) throw new SqliteCloudBackupError('sqlite_cloud_backup_missing', 'consultation');
    if (meta.appId !== current.appId) throw new SqliteCloudBackupError('sqlite_cloud_backup_other_app', 'consultation');
    if (meta.owner !== current.owner) throw new SqliteCloudBackupError('sqlite_cloud_backup_owner_mismatch', 'consultation');
    if (meta.generation !== current.generation) {
      throw new SqliteCloudBackupError('sqlite_cloud_restore_generation_mismatch', 'consultation');
    }

    await noteCloudOperationStep(current.runtime.fs, current.root, 'telechargement');
    let bytes: Uint8Array;
    try {
      bytes = await current.remote.download(meta.storagePath);
    } catch (error) {
      throw sqliteCloudBackupFailure(error, 'validation', 'telechargement');
    }
    assertSameAccount(current);
    if (bytes.byteLength !== meta.byteSize) throw new SqliteCloudBackupError('sqlite_cloud_backup_integrity', 'validation');
    if ((await current.runtime.sha256(bytes)) !== meta.contentSha256) {
      throw new SqliteCloudBackupError('sqlite_cloud_backup_integrity', 'validation');
    }
    const staging = `${current.activeDb}.cloud-download`;
    await current.runtime.fs.remove(staging).catch(() => undefined);
    let snapshotSha = meta.contentSha256;
    const segmented = isSegmented(meta.inventory);
    try {
      if (segmented) {
        const manifest = parseSegmentManifest(bytes, meta.owner, meta.appId);
        snapshotSha = manifest.sha256;
        await assembleSegments(current.runtime, current.remote, `${current.userId}/${current.appId}`, manifest, staging);
        assertSameAccount(current);
      } else {
        await current.runtime.fs.writeExclusive(staging, bytes);
      }
      await current.runtime.validateSnapshot(staging, meta.spaceId, meta.generation, meta.owner);
      if ((await fileDigest(current.runtime, staging)).sha256 !== snapshotSha) {
        throw new SqliteCloudBackupError('sqlite_cloud_backup_integrity', 'validation');
      }
    } catch (error) {
      await current.runtime.fs.remove(staging).catch(() => undefined);
      throw sqliteCloudBackupFailure(error, 'validation', 'candidate');
    }
    if (segmented) assembled = { runtime: current.runtime, path: staging };
    else await current.runtime.fs.remove(staging).catch(() => undefined);

    if (!injected) await createGuestGenerationBackup();
    assertSameAccount(current);
    if (await readCloudRestoreJournal(current.runtime, current.root)) {
      throw new SqliteCloudBackupError('sqlite_cloud_restore_pending', 'restauration');
    }
    if (await syncReconcilePending(current.runtime, current.root, current.activeDb)) {
      throw new SqliteCloudBackupError('sqlite_cloud_restore_pending', 'restauration', { substep: 'reconciliation' });
    }
    if (!injected && syncAppIdFromEnv() !== current.appId) {
      throw new SqliteCloudBackupError('sqlite_cloud_backup_other_app', 'restauration');
    }
    assertSameAccount(current);
    await current.closeActive();
    const identity = { owner: current.owner, spaceId: current.spaceId, generation: current.generation };
    let swapped = false;
    let adopted = false;
    try {
      await withSyncRestore(current.activeDb, async () => {
        assertSameAccount(current);
        const journal = await beginSyncReconcile(current.runtime, {
          root: current.root,
          activeDb: current.activeDb,
          owner: current.owner,
          kind: 'cloud',
          targetSha256: snapshotSha,
        });
        await restoreVerifiedCloudSnapshot(current.runtime, {
          root: current.root,
          activeDb: current.activeDb,
          ...(segmented ? { sourcePath: staging } : { bytes }),
          sha256: snapshotSha,
          current: identity,
          backup: { owner: meta.owner, spaceId: meta.spaceId, generation: meta.generation },
          syncReconcileId: journal.id,
        });
        swapped = true;
        await current.adoptRestoredSpace(meta.spaceId);
        adopted = true;
        await finishCloudRestoreJournal(current.runtime, current.root);
      });
    } catch (error) {
      // A pending swap must be reconciled by boot before any store can write.
      if (swapped) {
        throw new SqliteCloudBackupError('sqlite_cloud_restore_pending', 'restauration', {
          substep: adopted ? 'journal' : 'adoption',
        });
      }
      const pending = await readCloudRestoreJournal(current.runtime, current.root);
      if (pending || !(await current.runtime.fs.exists(current.activeDb))) {
        throw new SqliteCloudBackupError('sqlite_cloud_restore_pending', 'restauration', {
          substep: 'rollback', nativeCategory: sqliteCloudBackupFailure(error, 'restauration').code,
        });
      }
      try {
        await resumeSyncReconcileJournal(current.runtime, current.root, current.activeDb, current.owner);
      } catch {
        throw new SqliteCloudBackupError('sqlite_cloud_restore_pending', 'restauration', { substep: 'reconciliation' });
      }
      await reopenAfterRestore(current, false);
      throw error;
    }
    // The file journal is closed, so reconciliation may now rewrite the restored file.
    try {
      await withSyncRestore(current.activeDb, () =>
        resumeSyncReconcileJournal(current.runtime, current.root, current.activeDb, current.owner),
      );
    } catch (error) {
      throw new SqliteCloudBackupError('sqlite_cloud_restore_pending', 'restauration', {
        substep: 'reconciliation', nativeCategory: sqliteCloudBackupFailure(error, 'restauration').code,
      });
    }
    await reopenAfterRestore(current, true);
    await finishCloudOperationJournal(current.runtime.fs, current.root, null);
    return meta;
  } catch (error) {
    const failure = sqliteCloudBackupFailure(error, 'restauration');
    if (operation) {
      const pending = await readCloudRestoreJournal(operation.runtime, operation.root).catch(() => true);
      const reconciling = await syncReconcilePending(operation.runtime, operation.root, operation.activeDb).catch(() => true);
      await finishCloudOperationJournal(operation.runtime.fs, operation.root, failure.code, Boolean(pending) || reconciling);
    }
    throw failure;
  } finally {
    if (assembled) await assembled.runtime.fs.remove(assembled.path).catch(() => undefined);
  }
}

async function reopenAfterRestore(current: SqliteCloudBackupContext, applied: boolean) {
  try {
    await current.reopen();
  } catch (error) {
    throw new SqliteCloudBackupError(
      applied ? 'sqlite_cloud_restore_applied_reopen_failed' : 'sqlite_cloud_restore_reopen_failed',
      'restauration',
      { substep: 'reouverture', nativeCategory: sqliteCloudBackupFailure(error, 'restauration').nativeCategory },
    );
  }
}

export async function readInterruptedCloudOperation(): Promise<SqliteCloudOperationJournal | null> {
  try {
    if (injected) {
      const journal = await readCloudOperationJournal(injected.runtime.fs, injected.root);
      return journal && !journal.finished ? journal : null;
    }
    const owner = admittedGuestSpace()?.owner;
    if (!owner) return null;
    const native = await import('./nativeBackupRuntime.ts');
    const journal = await readCloudOperationJournal(native.createNativeBackupFs(), await native.nativeOwnerBackupRoot(owner));
    return journal && !journal.finished ? journal : null;
  } catch {
    return null;
  }
}
