/**
 * Portable generation backup and quarantine restore.
 * A failed candidate never replaces the last valid copy.
 * The two latest verified generations stay referenced by the catalog.
 */
import type { BackupFs } from './backupFs.ts';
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
  ) => Promise<GuestSnapshotIdentity>;
  sha256: (bytes: Uint8Array) => Promise<string>;
  randomHex: (bytes: number) => Promise<string>;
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

async function readCatalog(runtime: GenerationBackupRuntime, root: string): Promise<Catalog> {
  const raw = await runtime.fs.readText(joinBackupPath(root, 'catalog.json'));
  if (raw == null) return { currentId: null, previousId: null };
  if (!raw.trim()) throw new Error('sqlitepreview_backup_catalog_unknown');
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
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

async function writeCatalog(runtime: GenerationBackupRuntime, root: string, catalog: Catalog): Promise<void> {
  const target = joinBackupPath(root, 'catalog.json');
  const temp = joinBackupPath(root, `catalog.${await runtime.randomHex(6)}.tmp`);
  await runtime.fs.writeExclusive(temp, `${JSON.stringify(catalog)}\n`);
  await syncFile(runtime, temp);
  await runtime.fs.rename(temp, target);
  await syncDir(runtime, root);
}

async function writeJournal(runtime: GenerationBackupRuntime, root: string, journal: Journal): Promise<void> {
  const path = joinBackupPath(root, 'publish.journal.json');
  await runtime.fs.writeText(path, `${JSON.stringify(journal)}\n`);
  await syncFile(runtime, path);
  await syncDir(runtime, root);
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

async function moveDatabaseFamily(
  runtime: GenerationBackupRuntime,
  from: string,
  to: string,
): Promise<void> {
  for (const suffix of DB_SIDECARS) {
    const source = `${from}${suffix}`;
    if (await runtime.fs.exists(source)) {
      await runtime.fs.rename(source, `${to}${suffix}`);
    }
  }
}

async function removeDatabaseFamily(runtime: GenerationBackupRuntime, path: string): Promise<void> {
  for (const suffix of DB_SIDECARS) {
    await runtime.fs.remove(`${path}${suffix}`);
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
  const manifest = JSON.parse(raw) as BackupManifest;
  if (manifest.id !== id) throw new Error('sqlitepreview_backup_digest_mismatch');
  return manifest;
}

export async function readPublishedBackup(
  runtime: GenerationBackupRuntime,
  root: string,
  id: string,
): Promise<BackupManifest> {
  const manifest = await readManifest(runtime, root, id);
  const bytes = await runtime.fs.readBytes(joinBackupPath(root, id, 'snapshot.db'));
  if (bytes.length !== manifest.bytes || (await runtime.sha256(bytes)) !== manifest.sha256) {
    throw new Error('sqlitepreview_backup_digest_mismatch');
  }
  await runtime.validateSnapshot(joinBackupPath(root, id, 'snapshot.db'), manifest.spaceId, manifest.generation);
  return manifest;
}

export async function catalogState(runtime: GenerationBackupRuntime, root: string): Promise<Catalog> {
  return readCatalog(runtime, root);
}

export async function publishGenerationBackup(
  runtime: GenerationBackupRuntime,
  input: {
    root: string;
    sourceDb: string;
    spaceId: string;
    generation: string;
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
    const catalog = await readCatalog(runtime, input.root);
    if (catalog.currentId) await readPublishedBackup(runtime, input.root, catalog.currentId);
    if (catalog.previousId) await readPublishedBackup(runtime, input.root, catalog.previousId);
    if (await runtime.fs.exists(joinBackupPath(input.root, input.id))) {
      throw new Error('sqlitepreview_backup_id_exists');
    }
    if (!(await runtime.fs.exists(input.sourceDb))) throw new Error('sqlitepreview_backup_source_missing');

    const candidateDir = joinBackupPath(
      input.root,
      `candidate-${input.id}-${await runtime.randomHex(4)}`,
    );
    await runtime.fs.mkdir(candidateDir);
    await writeJournal(runtime, input.root, { id: input.id, phase: 'candidate', candidateDir });
    try {
      const candidate = joinBackupPath(candidateDir, 'snapshot.db');
      await runtime.snapshotSource(input.sourceDb, candidate);
      await syncFile(runtime, candidate);
      await input.faults?.afterSnapshot?.();
      const identity = await runtime.validateSnapshot(candidate, input.spaceId, input.generation);
      const bytes = await runtime.fs.readBytes(candidate);
      if (bytes.length === 0) throw new Error('sqlitepreview_backup_empty');
      const manifest: BackupManifest = {
        id: input.id,
        spaceId: identity.spaceId,
        generation: identity.generation,
        owner: identity.owner,
        origin: identity.origin,
        bytes: bytes.length,
        sha256: await runtime.sha256(bytes),
        previousId: catalog.currentId,
      };
      const manifestPath = joinBackupPath(candidateDir, 'manifest.json');
      await runtime.fs.writeExclusive(manifestPath, `${JSON.stringify(manifest)}\n`);
      await syncFile(runtime, manifestPath);
      await syncDir(runtime, candidateDir);
      await input.faults?.afterManifest?.();

      const published = joinBackupPath(input.root, input.id);
      await runtime.fs.rename(candidateDir, published);
      await syncDir(runtime, input.root);
      await writeJournal(runtime, input.root, { id: input.id, phase: 'published', candidateDir: published });
      await input.faults?.afterPublish?.();

      const next: Catalog = { currentId: input.id, previousId: catalog.currentId };
      await writeCatalog(runtime, input.root, next);
      await input.faults?.afterCatalogTemp?.();
      await clearJournal(runtime, input.root);
      return manifest;
    } catch (error) {
      const stillCatalog = await readCatalog(runtime, input.root);
      if (stillCatalog.currentId === catalog.currentId && stillCatalog.previousId === catalog.previousId) {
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
  const forbidden = new Set([
    joinBackupPath(input.root, input.backupId, 'snapshot.db'),
    ...(input.forbiddenPaths ?? []),
  ]);
  if (forbidden.has(input.quarantineDb)) throw new Error('sqlitepreview_restore_alias');
  if (await runtime.fs.exists(input.quarantineDb)) throw new Error('sqlitepreview_restore_quarantine_exists');
  await runtime.fs.mkdir(backupDirname(input.quarantineDb));
  const bytes = await runtime.fs.readBytes(joinBackupPath(input.root, input.backupId, 'snapshot.db'));
  if ((await runtime.sha256(bytes)) !== manifest.sha256) throw new Error('sqlitepreview_restore_digest_mismatch');
  await runtime.fs.writeExclusive(input.quarantineDb, bytes);
  await syncFile(runtime, input.quarantineDb);
  const again = await runtime.fs.readBytes(input.quarantineDb);
  if ((await runtime.sha256(again)) !== manifest.sha256) throw new Error('sqlitepreview_restore_digest_mismatch');
  await runtime.validateSnapshot(input.quarantineDb, manifest.spaceId, manifest.generation);
  return manifest;
}

async function writeRestoreJournal(
  runtime: GenerationBackupRuntime,
  root: string,
  journal: RestoreJournal,
): Promise<void> {
  const path = joinBackupPath(root, 'restore.journal.json');
  await runtime.fs.writeText(path, `${JSON.stringify(journal)}\n`);
  await syncFile(runtime, path);
  await syncDir(runtime, root);
}

async function clearRestoreJournal(runtime: GenerationBackupRuntime, root: string): Promise<void> {
  await runtime.fs.remove(joinBackupPath(root, 'restore.journal.json'));
  await syncDir(runtime, root);
}

async function rollbackActive(
  runtime: GenerationBackupRuntime,
  journal: RestoreJournal,
): Promise<void> {
  if (await runtime.fs.exists(journal.activeDb)) {
    await removeDatabaseFamily(runtime, journal.activeDb);
  }
  if (journal.hadActive && (await runtime.fs.exists(journal.rollbackDb))) {
    await moveDatabaseFamily(runtime, journal.rollbackDb, journal.activeDb);
  }
  await removeDatabaseFamily(runtime, journal.quarantineDb);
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
    faults?: BackupFaults;
  },
): Promise<BackupManifest> {
  return withPublishLock(runtime, input.root, async () => {
    if (await runtime.fs.exists(joinBackupPath(input.root, 'restore.journal.json'))) {
      throw new Error('sqlitepreview_restore_interrupted');
    }
    const quarantine = `${input.activeDb}.quarantine-${await runtime.randomHex(4)}`;
    const rollback = `${input.activeDb}.pre-restore`;
    if (await runtime.fs.exists(rollback)) throw new Error('sqlitepreview_restore_rollback_exists');
    const manifest = await restoreGenerationToQuarantine(runtime, {
      root: input.root,
      backupId: input.backupId,
      quarantineDb: quarantine,
      expectedSpaceId: input.expectedSpaceId,
      expectedGeneration: input.expectedGeneration,
      forbiddenPaths: [input.activeDb, rollback],
    });
    const hadActive = await runtime.fs.exists(input.activeDb);
    const journal: RestoreJournal = {
      backupId: input.backupId,
      phase: 'quarantine',
      activeDb: input.activeDb,
      quarantineDb: quarantine,
      rollbackDb: rollback,
      hadActive,
      expectedSpaceId: input.expectedSpaceId,
      expectedGeneration: input.expectedGeneration,
    };
    await writeRestoreJournal(runtime, input.root, journal);
    try {
      if (hadActive) {
        await moveDatabaseFamily(runtime, input.activeDb, rollback);
        await syncDir(runtime, backupDirname(input.activeDb));
        journal.phase = 'active-moved';
        await writeRestoreJournal(runtime, input.root, journal);
        await input.faults?.afterActiveMoved?.();
      }
      await moveDatabaseFamily(runtime, quarantine, input.activeDb);
      await syncDir(runtime, backupDirname(input.activeDb));
      journal.phase = 'swapped';
      await writeRestoreJournal(runtime, input.root, journal);
      await runtime.validateSnapshot(input.activeDb, input.expectedSpaceId, input.expectedGeneration);
      await clearRestoreJournal(runtime, input.root);
      return manifest;
    } catch (error) {
      await rollbackActive(runtime, journal);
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
    const raw = await runtime.fs.readText(journalPath);
    if (!raw) throw new Error('sqlitepreview_backup_interrupted');
    const journal = JSON.parse(raw) as Journal;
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
): Promise<'idle' | 'rolled-back' | 'completed'> {
  if (!(await runtime.fs.exists(root))) return 'idle';
  return withPublishLock(runtime, root, async () => {
    const journalPath = joinBackupPath(root, 'restore.journal.json');
    if (!(await runtime.fs.exists(journalPath))) return 'idle';
    const raw = await runtime.fs.readText(journalPath);
    if (!raw) throw new Error('sqlitepreview_restore_interrupted');
    const journal = JSON.parse(raw) as RestoreJournal;
    if (journal.phase === 'swapped' && (await runtime.fs.exists(journal.activeDb))) {
      try {
        await runtime.validateSnapshot(journal.activeDb, journal.expectedSpaceId, journal.expectedGeneration);
        await clearRestoreJournal(runtime, root);
        return 'completed';
      } catch {
        await rollbackActive(runtime, journal);
        await clearRestoreJournal(runtime, root);
        return 'rolled-back';
      }
    }
    await rollbackActive(runtime, journal);
    if (journal.hadActive && !(await runtime.fs.exists(journal.activeDb))) {
      throw new Error('sqlitepreview_restore_rollback_failed');
    }
    await clearRestoreJournal(runtime, root);
    return 'rolled-back';
  });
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
