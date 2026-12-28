/**
 * Portable generation backup and quarantine restore.
 * A failed candidate never replaces the last valid copy.
 * Restore never deletes a recoverable copy before another copy is verified.
 */
import type { OpeningsSqlDatabase } from '../openingsSqlite/OpeningsSqliteDatabase.ts';
import type { BackupFs } from './backupFs.ts';
import { canStream, copyFileExclusive, fileDigest as streamDigest, fileSize, STREAM_THRESHOLD, type IncrementalHash } from './backupStream.ts';
import { backupBasename, backupDirname, joinBackupPath } from './backupFs.ts';
import type { GuestSnapshotIdentity } from './guestSnapshotValidate.ts';

export type BackupManifest = {
  id: string;
  spaceId: string;
  generation: string;
  owner: string;
  origin: string;
  bytes: number;
  sha256: string;
  previousId: string | null;
};

export type Catalog = {
  currentId: string | null;
  previousId: string | null;
};

type Journal = {
  id: string;
  phase: 'candidate' | 'published' | 'catalog';
  candidateDir: string;
};

type RestoreJournal = {
  backupId: string;
  phase: 'quarantine' | 'active-moved' | 'swapped';
  activeDb: string;
  quarantineDb: string;
  rollbackDb: string;
  hadActive: boolean;
  expectedSpaceId: string;
  expectedGeneration: string;
  expectedOwner: string;
  sha256: string;
  syncReconcileId?: string;
};

export type BackupFaults = {
  afterSnapshot?: () => Promise<void> | void;
  afterManifest?: () => Promise<void> | void;
  afterCatalogTemp?: () => Promise<void> | void;
  afterPublish?: () => Promise<void> | void;
  afterActiveMoved?: () => Promise<void> | void;
};

export type GenerationBackupRuntime = {
  fs: BackupFs;
  snapshotSource: (sourceDb: string, candidate: string) => Promise<void>;
  validateSnapshot: (
    path: string,
    expectedSpaceId: string,
    expectedGeneration: string,
    expectedOwner: string,
  ) => Promise<GuestSnapshotIdentity>;
  sha256: (bytes: Uint8Array) => Promise<string>;
  /** Incremental SHA-256 for large files. */
  hasher?: () => IncrementalHash;
  randomHex: (bytes: number) => Promise<string>;
  logicalDigest?: (snapshotPath: string) => Promise<string | null>;
  logicalDigestVersion?: (snapshotPath: string) => Promise<number | null>;
  /** Open an existing database file for restore reconciliation. Never creates a file. */
  openDatabase?: (path: string) => Promise<OpeningsSqlDatabase>;
};

const DB_SIDECARS = ['', '-wal', '-shm', '-journal'] as const;
const locks = new Map<string, Promise<void>>();

function assertSafeId(id: string): void {
  if (!/^[A-Za-z0-9._-]+$/.test(id)) throw new Error('sqlitepreview_backup_id_invalid');
}

async function syncFile(runtime: GenerationBackupRuntime, path: string): Promise<void> {
  await runtime.fs.syncFile?.(path);
}

async function syncDir(runtime: GenerationBackupRuntime, path: string): Promise<void> {
  await runtime.fs.syncDir?.(path);
}

function parseJsonObject(raw: string): unknown {
  return JSON.parse(raw) as unknown;
}

async function readCatalogFile(runtime: GenerationBackupRuntime, path: string): Promise<Catalog | null> {
  const raw = await runtime.fs.readText(path);
  if (raw == null) return null;
  if (!raw.trim()) throw new Error('sqlitepreview_backup_catalog_unknown');
  let parsed: unknown;
  try {
    parsed = parseJsonObject(raw);
  } catch {
    throw new Error('sqlitepreview_backup_catalog_unknown');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('sqlitepreview_backup_catalog_unknown');
  }
  const catalog = parsed as Partial<Catalog>;
  const keys = Object.keys(catalog).sort().join(',');
  if (keys !== 'currentId,previousId') throw new Error('sqlitepreview_backup_catalog_unknown');
  if (!(catalog.currentId === null || typeof catalog.currentId === 'string')) {
    throw new Error('sqlitepreview_backup_catalog_unknown');
  }
  if (!(catalog.previousId === null || typeof catalog.previousId === 'string')) {
    throw new Error('sqlitepreview_backup_catalog_unknown');
  }
  if (catalog.currentId) assertSafeId(catalog.currentId);
  if (catalog.previousId) assertSafeId(catalog.previousId);
  return { currentId: catalog.currentId ?? null, previousId: catalog.previousId ?? null };
}

async function discoverValidGenerations(runtime: GenerationBackupRuntime, root: string): Promise<Catalog> {
  if (!runtime.fs.listDir) return { currentId: null, previousId: null };
  const names = await runtime.fs.listDir(root);
  const found: Array<{ id: string; at: number }> = [];
  for (const name of names) {
    if (!/^[A-Za-z0-9._-]+$/.test(name)) continue;
    if (name.startsWith('candidate-') || name.startsWith('catalog.') || name.endsWith('.tmp')) continue;
    const snapshot = joinBackupPath(root, name, 'snapshot.db');
    let present = false;
    try {
      present = await runtime.fs.exists(snapshot);
    } catch {
      continue;
    }
    if (!present) continue;
    if (!(await publishedReadable(runtime, root, name))) continue;
    const at = (await runtime.fs.modifiedAt?.(snapshot)) ?? (await runtime.fs.modifiedAt?.(joinBackupPath(root, name))) ?? 0;
    found.push({ id: name, at });
  }
  found.sort((left, right) => right.at - left.at || right.id.localeCompare(left.id));
  return {
    currentId: found[0]?.id ?? null,
    previousId: found[1]?.id ?? null,
  };
}

async function readCatalog(runtime: GenerationBackupRuntime, root: string): Promise<Catalog> {
  const primary = joinBackupPath(root, 'catalog.json');
  try {
    const catalog = await readCatalogFile(runtime, primary);
    if (catalog) return catalog;
  } catch {
    const discovered = await discoverValidGenerations(runtime, root);
    if (discovered.currentId || discovered.previousId) return discovered;
    const previous = await readCatalogFile(runtime, joinBackupPath(root, 'catalog.json.prev')).catch(() => null);
    if (previous) return previous;
    throw new Error('sqlitepreview_backup_catalog_unknown');
  }
  const discovered = await discoverValidGenerations(runtime, root);
  return discovered.currentId ? discovered : { currentId: null, previousId: null };
}

async function writeDurableText(
  runtime: GenerationBackupRuntime,
  path: string,
  text: string,
): Promise<void> {
  const temp = `${path}.${await runtime.randomHex(4)}.tmp`;
  await runtime.fs.writeExclusive(temp, text);
  await syncFile(runtime, temp);
  const written = await runtime.fs.readText(temp);
  if (written !== text) throw new Error('sqlitepreview_backup_metadata_truncated');
  const previous = `${path}.prev`;
  if (await runtime.fs.exists(path)) {
    const current = await runtime.fs.readText(path);
    if (current) {
      await runtime.fs.remove(previous);
      await runtime.fs.rename(path, previous);
    } else {
      await runtime.fs.remove(path);
    }
  }
  await runtime.fs.rename(temp, path);
  await syncDir(runtime, backupDirname(path));
  const published = await runtime.fs.readText(path);
  if (published !== text) {
    if (await runtime.fs.exists(previous)) {
      await runtime.fs.remove(path);
      await runtime.fs.rename(previous, path);
    }
    throw new Error('sqlitepreview_backup_metadata_truncated');
  }
}

async function writeCatalog(runtime: GenerationBackupRuntime, root: string, catalog: Catalog): Promise<void> {
  const target = joinBackupPath(root, 'catalog.json');
  const text = `${JSON.stringify(catalog)}\n`;
  const temp = joinBackupPath(root, `catalog.${await runtime.randomHex(6)}.tmp`);
  await runtime.fs.writeExclusive(temp, text);
  await syncFile(runtime, temp);
  const written = await runtime.fs.readText(temp);
  if (written !== text) throw new Error('sqlitepreview_backup_metadata_truncated');
  try {
    parseJsonObject(written ?? '');
  } catch {
    throw new Error('sqlitepreview_backup_catalog_unknown');
  }
  const previous = joinBackupPath(root, 'catalog.json.prev');
  if (await runtime.fs.exists(target)) {
    const current = await readCatalogFile(runtime, target).catch(() => null);
    if (current) {
      await runtime.fs.remove(previous);
      await runtime.fs.rename(target, previous);
    }
  }
  await runtime.fs.rename(temp, target);
  await syncDir(runtime, root);
  const published = await readCatalogFile(runtime, target);
  if (!published || published.currentId !== catalog.currentId || published.previousId !== catalog.previousId) {
    if (await runtime.fs.exists(previous)) {
      await runtime.fs.remove(target);
      await runtime.fs.rename(previous, target);
    }
    throw new Error('sqlitepreview_backup_catalog_unknown');
  }
}

async function writeJournal(runtime: GenerationBackupRuntime, root: string, journal: Journal): Promise<void> {
  await writeDurableText(runtime, joinBackupPath(root, 'publish.journal.json'), `${JSON.stringify(journal)}\n`);
}

async function clearJournal(runtime: GenerationBackupRuntime, root: string): Promise<void> {
  await runtime.fs.remove(joinBackupPath(root, 'publish.journal.json'));
  await syncDir(runtime, root);
}

async function withPublishLock<T>(
  runtime: GenerationBackupRuntime,
  root: string,
  work: () => Promise<T>,
): Promise<T> {
  const previous = locks.get(root) ?? Promise.resolve();
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  locks.set(
    root,
    previous.then(() => held),
  );
  await previous;
  const lockPath = joinBackupPath(root, 'publish.lock');
  try {
    try {
      await runtime.fs.writeExclusive(lockPath, 'locked\n');
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === 'EEXIST' || (await runtime.fs.exists(lockPath))) {
        throw new Error('sqlitepreview_backup_busy');
      }
      throw error;
    }
    try {
      return await work();
    } finally {
      await runtime.fs.remove(lockPath);
    }
  } finally {
    release();
    if (locks.get(root) === held) locks.delete(root);
  }
}

async function familyPresent(runtime: GenerationBackupRuntime, path: string): Promise<boolean> {
  for (const suffix of DB_SIDECARS) {
    if (await runtime.fs.exists(`${path}${suffix}`)) return true;
  }
  return false;
}

async function moveDatabaseFamily(
  runtime: GenerationBackupRuntime,
  from: string,
  to: string,
): Promise<void> {
  const moved: string[] = [];
  try {
    for (const suffix of DB_SIDECARS) {
      const source = `${from}${suffix}`;
      const target = `${to}${suffix}`;
      if (!(await runtime.fs.exists(source))) continue;
      if (await runtime.fs.exists(target)) throw new Error('sqlitepreview_restore_alias');
      await runtime.fs.rename(source, target);
      moved.push(suffix);
    }
  } catch (error) {
    for (const suffix of moved.reverse()) {
      const source = `${from}${suffix}`;
      const target = `${to}${suffix}`;
      if ((await runtime.fs.exists(target)) && !(await runtime.fs.exists(source))) {
        await runtime.fs.rename(target, source).catch(() => undefined);
      }
    }
    throw error;
  }
}

/** Move a family back even when the destination still holds a sidecar of that family. */
async function restoreDatabaseFamily(
  runtime: GenerationBackupRuntime,
  from: string,
  to: string,
): Promise<void> {
  if ((await runtime.fs.exists(from)) && !(await runtime.fs.exists(to))) {
    await runtime.fs.rename(from, to);
  }
  for (const suffix of DB_SIDECARS) {
    if (!suffix) continue;
    const source = `${from}${suffix}`;
    const target = `${to}${suffix}`;
    if ((await runtime.fs.exists(source)) && !(await runtime.fs.exists(target))) {
      await runtime.fs.rename(source, target);
    }
  }
}

/** Rejoin sidecars with the database file they were moved away from. */
async function reuniteDatabaseFamily(
  runtime: GenerationBackupRuntime,
  left: string,
  right: string,
): Promise<void> {
  const leftDb = await runtime.fs.exists(left);
  const rightDb = await runtime.fs.exists(right);
  if (leftDb && !rightDb) {
    for (const suffix of DB_SIDECARS) {
      if (!suffix) continue;
      if ((await runtime.fs.exists(`${right}${suffix}`)) && !(await runtime.fs.exists(`${left}${suffix}`))) {
        await runtime.fs.rename(`${right}${suffix}`, `${left}${suffix}`);
      }
    }
  } else if (rightDb && !leftDb) {
    for (const suffix of DB_SIDECARS) {
      if (!suffix) continue;
      if ((await runtime.fs.exists(`${left}${suffix}`)) && !(await runtime.fs.exists(`${right}${suffix}`))) {
        await runtime.fs.rename(`${left}${suffix}`, `${right}${suffix}`);
      }
    }
  }
}

async function removeDatabaseFamily(runtime: GenerationBackupRuntime, path: string): Promise<void> {
  for (const suffix of DB_SIDECARS) {
    await runtime.fs.remove(`${path}${suffix}`);
  }
}

async function fileDigest(runtime: GenerationBackupRuntime, path: string): Promise<string> {
  return (await streamDigest(runtime, path)).sha256;
}

async function rollbackAvailable(runtime: GenerationBackupRuntime, journal: RestoreJournal): Promise<boolean> {
  if (!journal.hadActive) return false;
  if (!(await runtime.fs.exists(journal.rollbackDb))) return false;
  return (await fileSize(runtime, journal.rollbackDb)) > 0;
}

async function copyDatabaseFamily(runtime: GenerationBackupRuntime, from: string, to: string): Promise<void> {
  for (const suffix of DB_SIDECARS) {
    const source = `${from}${suffix}`;
    if (!(await runtime.fs.exists(source))) continue;
    await copyFileExclusive(runtime, source, `${to}${suffix}`);
  }
}

/** A rollback copy may replace the active database only after identity validation. */
async function assertRollbackIdentity(runtime: GenerationBackupRuntime, journal: RestoreJournal): Promise<void> {
  if (!(await rollbackAvailable(runtime, journal))) {
    throw new Error('sqlitepreview_restore_rollback_failed');
  }
  // Validate a duplicate so opening SQLite cannot checkpoint or rewrite the rollback WAL.
  const probe = `${journal.rollbackDb}.identity-${await runtime.randomHex(3)}`;
  try {
    await copyDatabaseFamily(runtime, journal.rollbackDb, probe);
    await runtime.validateSnapshot(probe, journal.expectedSpaceId, journal.expectedGeneration, journal.expectedOwner);
  } catch {
    throw new Error('sqlitepreview_restore_rollback_failed');
  } finally {
    await removeDatabaseFamily(runtime, probe);
  }
}

async function readManifest(
  runtime: GenerationBackupRuntime,
  root: string,
  id: string,
): Promise<BackupManifest> {
  assertSafeId(id);
  const raw = await runtime.fs.readText(joinBackupPath(root, id, 'manifest.json'));
  if (raw == null) throw new Error('sqlitepreview_backup_digest_mismatch');
  let manifest: BackupManifest;
  try {
    manifest = JSON.parse(raw) as BackupManifest;
  } catch {
    throw new Error('sqlitepreview_backup_manifest_unreadable');
  }
  if (!manifest || manifest.id !== id || typeof manifest.sha256 !== 'string') {
    throw new Error('sqlitepreview_backup_digest_mismatch');
  }
  return manifest;
}

async function publishedReadable(
  runtime: GenerationBackupRuntime,
  root: string,
  id: string,
): Promise<boolean> {
  try {
    await readPublishedBackup(runtime, root, id);
    return true;
  } catch {
    return false;
  }
}

export async function readPublishedBackup(
  runtime: GenerationBackupRuntime,
  root: string,
  id: string,
): Promise<BackupManifest> {
  const manifest = await readManifest(runtime, root, id);
  const found = await streamDigest(runtime, joinBackupPath(root, id, 'snapshot.db'));
  if (found.bytes !== manifest.bytes || found.sha256 !== manifest.sha256) {
    throw new Error('sqlitepreview_backup_digest_mismatch');
  }
  if (!manifest.owner) throw new Error('sqlitepreview_backup_identity_mismatch');
  await runtime.validateSnapshot(joinBackupPath(root, id, 'snapshot.db'), manifest.spaceId, manifest.generation, manifest.owner);
  return manifest;
}

export async function catalogState(runtime: GenerationBackupRuntime, root: string): Promise<Catalog> {
  return readCatalog(runtime, root);
}

async function survivingGenerations(
  runtime: GenerationBackupRuntime,
  root: string,
  catalog: Catalog,
): Promise<Catalog> {
  const currentOk = catalog.currentId ? await publishedReadable(runtime, root, catalog.currentId) : false;
  const previousOk = catalog.previousId ? await publishedReadable(runtime, root, catalog.previousId) : false;
  if (catalog.currentId && !currentOk && previousOk) {
    return { currentId: catalog.previousId, previousId: null };
  }
  if (catalog.currentId && !currentOk && !previousOk) {
    return { currentId: null, previousId: null };
  }
  if (catalog.previousId && !previousOk) {
    return { currentId: catalog.currentId, previousId: null };
  }
  return catalog;
}

export async function publishGenerationBackup(
  runtime: GenerationBackupRuntime,
  input: {
    root: string;
    sourceDb: string;
    spaceId: string;
    generation: string;
    owner: string;
    id: string;
    faults?: BackupFaults;
  },
): Promise<BackupManifest> {
  assertSafeId(input.id);
  await runtime.fs.mkdir(input.root);
  return withPublishLock(runtime, input.root, async () => {
    if (await runtime.fs.exists(joinBackupPath(input.root, 'publish.journal.json'))) {
      throw new Error('sqlitepreview_backup_interrupted');
    }
    if (await runtime.fs.exists(joinBackupPath(input.root, 'restore.journal.json'))) {
      throw new Error('sqlitepreview_restore_interrupted');
    }
    const stored = await readCatalog(runtime, input.root);
    const catalog = await survivingGenerations(runtime, input.root, stored);
    if (await runtime.fs.exists(joinBackupPath(input.root, input.id))) {
      throw new Error('sqlitepreview_backup_id_exists');
    }
    if (!(await runtime.fs.exists(input.sourceDb))) throw new Error('sqlitepreview_backup_source_missing');

    const candidateDir = joinBackupPath(
      input.root,
      `candidate-${input.id}-${await runtime.randomHex(4)}`,
    );
    await runtime.fs.mkdir(candidateDir);
    try {
      await writeJournal(runtime, input.root, { id: input.id, phase: 'candidate', candidateDir });
    } catch (error) {
      if (!(await runtime.fs.exists(joinBackupPath(input.root, 'publish.journal.json')).catch(() => true))) {
        await runtime.fs.remove(candidateDir, { recursive: true }).catch(() => undefined);
      }
      throw error;
    }
    try {
      const candidate = joinBackupPath(candidateDir, 'snapshot.db');
      await runtime.snapshotSource(input.sourceDb, candidate);
      await syncFile(runtime, candidate);
      await input.faults?.afterSnapshot?.();
      if (!input.owner) throw new Error('sqlitepreview_backup_identity_mismatch');
      const identity = await runtime.validateSnapshot(candidate, input.spaceId, input.generation, input.owner);
      const found = await streamDigest(runtime, candidate);
      if (found.bytes === 0) throw new Error('sqlitepreview_backup_empty');
      const manifest: BackupManifest = {
        id: input.id,
        spaceId: identity.spaceId,
        generation: identity.generation,
        owner: identity.owner,
        origin: identity.origin,
        bytes: found.bytes,
        sha256: found.sha256,
        previousId: catalog.currentId,
      };
      const manifestPath = joinBackupPath(candidateDir, 'manifest.json');
      await runtime.fs.writeExclusive(manifestPath, `${JSON.stringify(manifest)}\n`);
      await syncFile(runtime, manifestPath);
      await syncDir(runtime, candidateDir);
      await input.faults?.afterManifest?.();
      const reread = await runtime.fs.readText(manifestPath);
      let parsed: BackupManifest;
      try {
        parsed = JSON.parse(reread ?? '') as BackupManifest;
      } catch {
        throw new Error('sqlitepreview_backup_manifest_unreadable');
      }
      if (parsed.sha256 !== manifest.sha256 || parsed.bytes !== manifest.bytes || parsed.id !== manifest.id) {
        throw new Error('sqlitepreview_backup_digest_mismatch');
      }
      if ((await fileDigest(runtime, candidate)) !== manifest.sha256) {
        throw new Error('sqlitepreview_backup_digest_mismatch');
      }

      const published = joinBackupPath(input.root, input.id);
      await runtime.fs.rename(candidateDir, published);
      await syncDir(runtime, input.root);
      await readPublishedBackup(runtime, input.root, input.id);
      await writeJournal(runtime, input.root, { id: input.id, phase: 'published', candidateDir: published });
      await input.faults?.afterPublish?.();

      const next: Catalog = { currentId: input.id, previousId: catalog.currentId };
      await writeCatalog(runtime, input.root, next);
      await input.faults?.afterCatalogTemp?.();
      const confirmed = await readCatalog(runtime, input.root);
      if (confirmed.currentId !== next.currentId || confirmed.previousId !== next.previousId) {
        throw new Error('sqlitepreview_backup_catalog_unknown');
      }
      await readPublishedBackup(runtime, input.root, input.id);
      await clearJournal(runtime, input.root);
      return manifest;
    } catch (error) {
      const stillCatalog = await readCatalog(runtime, input.root).catch(() => stored);
      if (stillCatalog.currentId === stored.currentId && stillCatalog.previousId === stored.previousId) {
        await runtime.fs.remove(candidateDir, { recursive: true });
        if (!(await runtime.fs.exists(joinBackupPath(input.root, input.id)))) {
          await clearJournal(runtime, input.root);
        }
      }
      throw error;
    }
  });
}

export async function restoreGenerationToQuarantine(
  runtime: GenerationBackupRuntime,
  input: {
    root: string;
    backupId: string;
    quarantineDb: string;
    expectedSpaceId?: string;
    expectedGeneration?: string;
    expectedOwner?: string;
    forbiddenPaths?: string[];
  },
): Promise<BackupManifest> {
  if (/\.anychess$/i.test(input.backupId) || /\.anychess$/i.test(input.quarantineDb)) {
    throw new Error('sqlitepreview_restore_legacy_refused');
  }
  const manifest = await readPublishedBackup(runtime, input.root, input.backupId);
  if (input.expectedSpaceId && manifest.spaceId !== input.expectedSpaceId) {
    throw new Error('sqlitepreview_restore_identity_mismatch');
  }
  if (input.expectedGeneration && manifest.generation !== input.expectedGeneration) {
    throw new Error('sqlitepreview_restore_identity_mismatch');
  }
  if (input.expectedOwner && manifest.owner !== input.expectedOwner) {
    throw new Error('sqlitepreview_restore_identity_mismatch');
  }
  const forbidden = new Set([
    joinBackupPath(input.root, input.backupId, 'snapshot.db'),
    ...(input.forbiddenPaths ?? []),
  ]);
  if (forbidden.has(input.quarantineDb)) throw new Error('sqlitepreview_restore_alias');
  if (await runtime.fs.exists(input.quarantineDb)) throw new Error('sqlitepreview_restore_quarantine_exists');
  await runtime.fs.mkdir(backupDirname(input.quarantineDb));
  const source = joinBackupPath(input.root, input.backupId, 'snapshot.db');
  if (canStream(runtime) && (await runtime.fs.size!(source)) > STREAM_THRESHOLD) {
    if ((await fileDigest(runtime, source)) !== manifest.sha256) throw new Error('sqlitepreview_restore_digest_mismatch');
    await copyFileExclusive(runtime, source, input.quarantineDb);
  } else {
    const bytes = await runtime.fs.readBytes(source);
    if ((await runtime.sha256(bytes)) !== manifest.sha256) throw new Error('sqlitepreview_restore_digest_mismatch');
    await runtime.fs.writeExclusive(input.quarantineDb, bytes);
  }
  await syncFile(runtime, input.quarantineDb);
  if ((await fileDigest(runtime, input.quarantineDb)) !== manifest.sha256) throw new Error('sqlitepreview_restore_digest_mismatch');
  await runtime.validateSnapshot(input.quarantineDb, manifest.spaceId, manifest.generation, manifest.owner);
  return manifest;
}

// The published phase stays in place until a verified temporary file replaces it.
async function writeRestoreJournal(
  runtime: GenerationBackupRuntime,
  root: string,
  journal: RestoreJournal,
): Promise<void> {
  const target = joinBackupPath(root, 'restore.journal.json');
  const temp = `${target}.tmp`;
  const text = `${JSON.stringify(journal)}\n`;
  await runtime.fs.writeText(temp, text);
  await syncFile(runtime, temp);
  if ((await runtime.fs.readText(temp)) !== text) throw new Error('sqlitepreview_backup_metadata_truncated');
  await runtime.fs.rename(temp, target);
  await syncDir(runtime, root);
}

/** Reconciliation named by a pending local restore journal. */
export async function pendingRestoreSyncId(runtime: GenerationBackupRuntime, root: string): Promise<string | undefined> {
  if (!(await runtime.fs.exists(root))) return undefined;
  const journal = await readRestoreJournal(runtime, root);
  return journal && journal !== 'unreadable' ? journal.syncReconcileId : undefined;
}

async function clearRestoreJournal(runtime: GenerationBackupRuntime, root: string): Promise<void> {
  const target = joinBackupPath(root, 'restore.journal.json');
  await runtime.fs.remove(`${target}.tmp`);
  await runtime.fs.remove(`${target}.prev`);
  await runtime.fs.remove(target);
  await syncDir(runtime, root);
}

async function readRestoreJournal(
  runtime: GenerationBackupRuntime,
  root: string,
): Promise<RestoreJournal | 'unreadable' | null> {
  const path = joinBackupPath(root, 'restore.journal.json');
  if (!(await runtime.fs.exists(path))) return null;
  const raw = await runtime.fs.readText(path);
  if (!raw) return 'unreadable';
  try {
    const journal = JSON.parse(raw) as RestoreJournal;
    if (!journal?.activeDb || !journal.rollbackDb || !journal.quarantineDb || !journal.expectedOwner) return 'unreadable';
    return journal;
  } catch {
    const previous = await runtime.fs.readText(`${path}.prev`);
    if (previous) {
      try {
        const journal = JSON.parse(previous) as RestoreJournal;
        if (journal?.activeDb && journal.rollbackDb && journal.quarantineDb && journal.expectedOwner) return journal;
      } catch {
        return 'unreadable';
      }
    }
    return 'unreadable';
  }
}

/**
 * Put the original active database back.
 * The active family is removed only after the rollback copy is present and non-empty.
 */
async function rollbackActive(
  runtime: GenerationBackupRuntime,
  journal: RestoreJournal,
): Promise<void> {
  await reuniteDatabaseFamily(runtime, journal.activeDb, journal.rollbackDb);
  await reuniteDatabaseFamily(runtime, journal.quarantineDb, journal.activeDb);

  const activePresent = await runtime.fs.exists(journal.activeDb);
  const rollbackPresent = await rollbackAvailable(runtime, journal);

  if (!journal.hadActive) {
    if (await runtime.fs.exists(journal.activeDb)) {
      const digest = await fileDigest(runtime, journal.activeDb).catch(() => null);
      if (digest === journal.sha256) await removeDatabaseFamily(runtime, journal.activeDb);
    }
    await removeDatabaseFamily(runtime, journal.quarantineDb);
    return;
  }

  if (!rollbackPresent) {
    if (!(await runtime.fs.exists(journal.activeDb))) {
      throw new Error('sqlitepreview_restore_rollback_failed');
    }
    await removeDatabaseFamily(runtime, journal.quarantineDb);
    return;
  }

  // Refuse a foreign or unreadable copy before it can occupy the active path.
  await assertRollbackIdentity(runtime, journal);

  if (!activePresent) {
    await restoreDatabaseFamily(runtime, journal.rollbackDb, journal.activeDb);
    if (!(await runtime.fs.exists(journal.activeDb))) {
      throw new Error('sqlitepreview_restore_rollback_failed');
    }
    await removeDatabaseFamily(runtime, journal.quarantineDb);
    return;
  }

  const activeDigest = await fileDigest(runtime, journal.activeDb).catch(() => null);
  const swapStarted = journal.phase === 'active-moved' || journal.phase === 'swapped' || activeDigest === journal.sha256;
  if (!swapStarted) {
    await removeDatabaseFamily(runtime, journal.quarantineDb);
    return;
  }

  const discard = `${journal.activeDb}.discard-${await runtime.randomHex(3)}`;
  await moveDatabaseFamily(runtime, journal.activeDb, discard);
  try {
    await restoreDatabaseFamily(runtime, journal.rollbackDb, journal.activeDb);
  } catch (error) {
    if (!(await runtime.fs.exists(journal.activeDb)) && (await runtime.fs.exists(discard))) {
      await restoreDatabaseFamily(runtime, discard, journal.activeDb);
    }
    throw error;
  }
  if (!(await runtime.fs.exists(journal.activeDb))) {
    throw new Error('sqlitepreview_restore_rollback_failed');
  }
  await removeDatabaseFamily(runtime, discard);
  await removeDatabaseFamily(runtime, journal.quarantineDb);
}

async function rotatePreviousRollback(
  runtime: GenerationBackupRuntime,
  activeDb: string,
  expectedSpaceId: string,
  expectedGeneration: string,
  expectedOwner: string,
): Promise<void> {
  const rollback = `${activeDb}.pre-restore`;
  if (!(await familyPresent(runtime, rollback))) return;
  if (!(await runtime.fs.exists(activeDb))) throw new Error('sqlitepreview_restore_rollback_failed');
  await runtime.validateSnapshot(activeDb, expectedSpaceId, expectedGeneration, expectedOwner);
  const retained = `${activeDb}.pre-restore.retained`;
  if (await familyPresent(runtime, retained)) {
    await removeDatabaseFamily(runtime, retained);
  }
  await moveDatabaseFamily(runtime, rollback, retained);
}

/**
 * Restore into the active path after quarantine validation.
 * The caller must close every connection to the active database first.
 * A failed switch puts the previous active file and its WAL sidecars back.
 */
export async function restoreGenerationToActive(
  runtime: GenerationBackupRuntime,
  input: {
    root: string;
    backupId: string;
    activeDb: string;
    expectedSpaceId: string;
    expectedGeneration: string;
    expectedOwner: string;
    faults?: BackupFaults;
    syncReconcileId?: string;
  },
): Promise<BackupManifest> {
  return withPublishLock(runtime, input.root, async () => {
    const existing = await readRestoreJournal(runtime, input.root);
    if (existing === 'unreadable') throw new Error('sqlitepreview_restore_journal_unreadable');
    if (existing) throw new Error('sqlitepreview_restore_interrupted');
    if (!input.expectedOwner) throw new Error('sqlitepreview_restore_identity_mismatch');
    await rotatePreviousRollback(
      runtime,
      input.activeDb,
      input.expectedSpaceId,
      input.expectedGeneration,
      input.expectedOwner,
    );
    const quarantine = `${input.activeDb}.quarantine-${await runtime.randomHex(4)}`;
    const rollback = `${input.activeDb}.pre-restore`;
    if (await familyPresent(runtime, rollback)) throw new Error('sqlitepreview_restore_rollback_exists');
    let manifest: BackupManifest;
    let journal: RestoreJournal;
    let hadActive: boolean;
    try {
      manifest = await restoreGenerationToQuarantine(runtime, {
        root: input.root,
        backupId: input.backupId,
        quarantineDb: quarantine,
        expectedSpaceId: input.expectedSpaceId,
        expectedGeneration: input.expectedGeneration,
        expectedOwner: input.expectedOwner,
        forbiddenPaths: [input.activeDb, rollback],
      });
      hadActive = await runtime.fs.exists(input.activeDb);
      journal = {
        backupId: input.backupId,
        phase: 'quarantine',
        activeDb: input.activeDb,
        quarantineDb: quarantine,
        rollbackDb: rollback,
        hadActive,
        expectedSpaceId: input.expectedSpaceId,
        expectedGeneration: input.expectedGeneration,
        expectedOwner: input.expectedOwner,
        sha256: manifest.sha256,
        ...(input.syncReconcileId ? { syncReconcileId: input.syncReconcileId } : {}),
      };
      await writeRestoreJournal(runtime, input.root, journal);
    } catch (error) {
      // No published journal names this copy yet.
      if (!(await runtime.fs.exists(joinBackupPath(input.root, 'restore.journal.json')).catch(() => true))) {
        await removeDatabaseFamily(runtime, quarantine).catch(() => undefined);
      }
      throw error;
    }
    try {
      if (hadActive) {
        await moveDatabaseFamily(runtime, input.activeDb, rollback);
        await reuniteDatabaseFamily(runtime, rollback, input.activeDb);
    if (!(await runtime.fs.exists(rollback))) {
      throw new Error('sqlitepreview_restore_rollback_failed');
    }
        await syncDir(runtime, backupDirname(input.activeDb));
        journal.phase = 'active-moved';
        await writeRestoreJournal(runtime, input.root, journal);
        await input.faults?.afterActiveMoved?.();
      }
      await moveDatabaseFamily(runtime, quarantine, input.activeDb);
      await reuniteDatabaseFamily(runtime, input.activeDb, quarantine);
      await syncDir(runtime, backupDirname(input.activeDb));
      journal.phase = 'swapped';
      await writeRestoreJournal(runtime, input.root, journal);
      await runtime.validateSnapshot(input.activeDb, input.expectedSpaceId, input.expectedGeneration, input.expectedOwner);
      if ((await fileDigest(runtime, input.activeDb)) !== manifest.sha256) {
        throw new Error('sqlitepreview_restore_digest_mismatch');
      }
      await clearRestoreJournal(runtime, input.root);
      return manifest;
    } catch (error) {
      await rollbackActive(runtime, journal);
      if (journal.hadActive && !(await runtime.fs.exists(journal.activeDb))) {
        throw new Error('sqlitepreview_restore_rollback_failed');
      }
      await clearRestoreJournal(runtime, input.root);
      throw error;
    }
  });
}

export async function resumeInterruptedPublication(
  runtime: GenerationBackupRuntime,
  root: string,
): Promise<Catalog> {
  return withPublishLock(runtime, root, async () => {
    const journalPath = joinBackupPath(root, 'publish.journal.json');
    if (!(await runtime.fs.exists(journalPath))) return readCatalog(runtime, root);
    const raw = (await runtime.fs.readText(journalPath)) ?? (await runtime.fs.readText(`${journalPath}.prev`));
    if (!raw) throw new Error('sqlitepreview_backup_interrupted');
    let journal: Journal;
    try {
      journal = JSON.parse(raw) as Journal;
    } catch {
      await runtime.fs.rename(journalPath, `${journalPath}.unreadable`);
      return readCatalog(runtime, root);
    }
    const catalog = await readCatalog(runtime, root);
    if (catalog.currentId === journal.id) {
      await readPublishedBackup(runtime, root, journal.id);
      await clearJournal(runtime, root);
      return catalog;
    }
    if (journal.phase === 'candidate') {
      await runtime.fs.remove(journal.candidateDir, { recursive: true });
      await clearJournal(runtime, root);
      return catalog;
    }
    if (journal.phase === 'published' && (await runtime.fs.exists(joinBackupPath(root, journal.id, 'snapshot.db')))) {
      const manifest = await readPublishedBackup(runtime, root, journal.id);
      const next = { currentId: manifest.id, previousId: catalog.currentId };
      await writeCatalog(runtime, root, next);
      await clearJournal(runtime, root);
      return next;
    }
    throw new Error('sqlitepreview_backup_interrupted');
  });
}

export async function resumeInterruptedRestore(
  runtime: GenerationBackupRuntime,
  root: string,
  activeDb: string | undefined,
  identity: { owner: string; spaceId: string; generation: string },
): Promise<'idle' | 'rolled-back' | 'completed'> {
  if (!(await runtime.fs.exists(root))) return 'idle';
  return withPublishLock(runtime, root, async () => {
    const journal = await readRestoreJournal(runtime, root);
    if (!journal) return 'idle';
    if (journal === 'unreadable') {
      const journalPath = joinBackupPath(root, 'restore.journal.json');
      if (activeDb && (await runtime.fs.exists(activeDb))) {
        await runtime.fs.rename(journalPath, `${journalPath}.unreadable`);
        return 'idle';
      }
      throw new Error('sqlitepreview_restore_journal_unreadable');
    }
    if (
      !identity?.owner ||
      !identity.spaceId ||
      !identity.generation ||
      journal.expectedOwner !== identity.owner ||
      journal.expectedSpaceId !== identity.spaceId ||
      journal.expectedGeneration !== identity.generation
    ) {
      throw new Error('sqlitepreview_restore_identity_mismatch');
    }
    await reuniteDatabaseFamily(runtime, journal.activeDb, journal.rollbackDb);
    if (journal.phase === 'swapped' && (await runtime.fs.exists(journal.activeDb))) {
      try {
        await runtime.validateSnapshot(
          journal.activeDb,
          journal.expectedSpaceId,
          journal.expectedGeneration,
          journal.expectedOwner,
        );
        if ((await fileDigest(runtime, journal.activeDb)) !== journal.sha256) {
          throw new Error('sqlitepreview_restore_digest_mismatch');
        }
        await clearRestoreJournal(runtime, root);
        return 'completed';
      } catch {
        await rollbackActive(runtime, journal);
        await clearRestoreJournal(runtime, root);
        return 'rolled-back';
      }
    }
    if (journal.hadActive && (await runtime.fs.exists(journal.activeDb)) && !(await rollbackAvailable(runtime, journal))) {
      await removeDatabaseFamily(runtime, journal.quarantineDb);
      await clearRestoreJournal(runtime, root);
      return 'rolled-back';
    }
    await rollbackActive(runtime, journal);
    if (journal.hadActive && !(await runtime.fs.exists(journal.activeDb))) {
      throw new Error('sqlitepreview_restore_rollback_failed');
    }
    await clearRestoreJournal(runtime, root);
    return 'rolled-back';
  });
}

/** Put the verified rollback copy back after a restore that could not be reopened. */
export async function recoverActiveFromRollback(
  runtime: GenerationBackupRuntime,
  input: { activeDb: string; expectedSpaceId: string; expectedGeneration: string; expectedOwner: string },
): Promise<void> {
  const rollback = `${input.activeDb}.pre-restore`;
  if (!(await runtime.fs.exists(rollback))) throw new Error('sqlitepreview_restore_rollback_failed');
  if ((await fileSize(runtime, rollback)) === 0) throw new Error('sqlitepreview_restore_rollback_failed');
  // Refuse an unreadable or foreign rollback copy before it can replace the active file.
  try {
    await assertRollbackIdentity(runtime, {
      backupId: 'recover',
      phase: 'active-moved',
      activeDb: input.activeDb,
      quarantineDb: `${input.activeDb}.quarantine-recover`,
      rollbackDb: rollback,
      hadActive: true,
      expectedSpaceId: input.expectedSpaceId,
      expectedGeneration: input.expectedGeneration,
      expectedOwner: input.expectedOwner,
      sha256: '0',
    });
  } catch {
    throw new Error('sqlitepreview_restore_rollback_failed');
  }
  if (await runtime.fs.exists(input.activeDb)) {
    const discard = `${input.activeDb}.discard-reopen`;
    await moveDatabaseFamily(runtime, input.activeDb, discard);
    try {
      await moveDatabaseFamily(runtime, rollback, input.activeDb);
    } catch (error) {
      if (!(await runtime.fs.exists(input.activeDb))) {
        await moveDatabaseFamily(runtime, discard, input.activeDb);
      }
      throw error;
    }
    await runtime.validateSnapshot(input.activeDb, input.expectedSpaceId, input.expectedGeneration, input.expectedOwner);
    await removeDatabaseFamily(runtime, discard);
    return;
  }
  await moveDatabaseFamily(runtime, rollback, input.activeDb);
  await runtime.validateSnapshot(input.activeDb, input.expectedSpaceId, input.expectedGeneration, input.expectedOwner);
}

/** Removes quarantine copies left by an interrupted restore that no journal refers to. */
export async function removeOrphanQuarantines(runtime: GenerationBackupRuntime, root: string, activeDb: string): Promise<void> {
  const fs = runtime.fs;
  if (!fs.listDir || !(await fs.exists(activeDb))) return;
  const journal = joinBackupPath(root, 'restore.journal.json');
  for (const suffix of ['', '.prev', '.unreadable']) if (await fs.exists(journal + suffix)) return;
  const dir = backupDirname(activeDb);
  const prefix = `${backupBasename(activeDb)}.quarantine-`;
  for (const name of await fs.listDir(dir)) {
    if (name.startsWith(prefix) && /^[0-9a-f]{8}(-wal|-shm|-journal)?$/.test(name.slice(prefix.length))) await fs.remove(joinBackupPath(dir, name));
  }
}

export async function removeFailedCandidate(
  runtime: GenerationBackupRuntime,
  root: string,
  id: string,
): Promise<void> {
  assertSafeId(id);
  if (await runtime.fs.exists(joinBackupPath(root, 'publish.journal.json'))) {
    throw new Error('sqlitepreview_backup_interrupted');
  }
  const catalog = await readCatalog(runtime, root);
  if (catalog.currentId === id || catalog.previousId === id) {
    throw new Error('sqlitepreview_backup_referenced');
  }
  await runtime.fs.remove(joinBackupPath(root, `candidate-${id}`), { recursive: true });
}

export function publishedSnapshotPath(root: string, id: string): string {
  return joinBackupPath(root, id, 'snapshot.db');
}

export { backupBasename };
