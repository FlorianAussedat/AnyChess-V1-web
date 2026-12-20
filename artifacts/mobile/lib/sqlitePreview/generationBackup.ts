import { createHash, randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { mkdir, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  SQLITE_PREVIEW_GENERATION,
  SQLITE_PREVIEW_META,
  SQLITE_PREVIEW_ORIGIN,
  SQLITE_PREVIEW_OWNER,
  SQLITE_PREVIEW_SCHEMA,
} from './constants.ts';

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

type Catalog = {
  currentId: string | null;
  previousId: string | null;
};

type Journal = {
  id: string;
  phase: 'candidate' | 'published' | 'catalog';
  candidateDir: string;
};

export type BackupFaults = {
  afterSnapshot?: () => Promise<void> | void;
  afterManifest?: () => Promise<void> | void;
  afterCatalogTemp?: () => Promise<void> | void;
  afterPublish?: () => Promise<void> | void;
};

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

async function syncPath(path: string): Promise<void> {
  const handle = await open(path, 'r');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function syncDir(path: string): Promise<void> {
  const handle = await open(path, 'r');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

function assertSafeId(id: string): void {
  if (!/^[A-Za-z0-9._-]+$/.test(id)) throw new Error('sqlitepreview_backup_id_invalid');
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

async function readCatalog(root: string): Promise<Catalog> {
  let raw: string;
  try {
    raw = await readFile(join(root, 'catalog.json'), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { currentId: null, previousId: null };
    throw error;
  }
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

async function writeCatalog(root: string, catalog: Catalog): Promise<void> {
  const target = join(root, 'catalog.json');
  const temp = join(root, `catalog.${process.pid}.${randomBytes(6).toString('hex')}.tmp`);
  const handle = await open(temp, 'wx');
  try {
    await handle.writeFile(`${JSON.stringify(catalog)}\n`);
    await handle.sync();
  } finally {
    await handle.close();
  }
  await rename(temp, target);
  await syncDir(root);
}

async function writeJournal(root: string, journal: Journal): Promise<void> {
  const path = join(root, 'publish.journal.json');
  const handle = await open(path, 'w');
  try {
    await handle.writeFile(`${JSON.stringify(journal)}\n`);
    await handle.sync();
  } finally {
    await handle.close();
  }
  await syncDir(root);
}

async function clearJournal(root: string): Promise<void> {
  await rm(join(root, 'publish.journal.json'), { force: true });
  await syncDir(root);
}

async function withPublishLock<T>(root: string, work: () => Promise<T>): Promise<T> {
  const lockPath = join(root, 'publish.lock');
  let handle;
  try {
    handle = await open(lockPath, 'wx');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new Error('sqlitepreview_backup_busy');
    }
    throw error;
  }
  try {
    await handle.writeFile(`${process.pid}\n`);
    await handle.sync();
    return await work();
  } finally {
    await handle.close();
    await rm(lockPath, { force: true });
  }
}

function metaValue(db: DatabaseSync, key: string): string | null {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value?: string } | undefined;
  return row?.value ?? null;
}

function validateSnapshot(path: string, expectedSpaceId: string, expectedGeneration: string): {
  spaceId: string;
  generation: string;
  owner: string;
  origin: string;
} {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    db.exec('PRAGMA foreign_keys = ON');
    const integrity = db.prepare('PRAGMA integrity_check').get() as { integrity_check?: string };
    if (integrity?.integrity_check !== 'ok') throw new Error('sqlitepreview_backup_integrity');
    const fk = db.prepare('PRAGMA foreign_key_check').get();
    if (fk) throw new Error('sqlitepreview_backup_foreign_keys');
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>;
    const names = new Set(tables.map((row) => row.name));
    for (const table of ['meta', 'game_folders', 'games', 'game_sources', 'files']) {
      if (!names.has(table)) throw new Error('sqlitepreview_backup_empty');
    }
    const spaceId = metaValue(db, SQLITE_PREVIEW_META.spaceId);
    const generation = metaValue(db, SQLITE_PREVIEW_META.generation);
    const owner = metaValue(db, SQLITE_PREVIEW_META.owner);
    const origin = metaValue(db, SQLITE_PREVIEW_META.origin);
    const schema = metaValue(db, SQLITE_PREVIEW_META.schema);
    if (
      !spaceId ||
      spaceId !== expectedSpaceId ||
      generation !== expectedGeneration ||
      generation !== SQLITE_PREVIEW_GENERATION ||
      owner !== SQLITE_PREVIEW_OWNER ||
      origin !== SQLITE_PREVIEW_ORIGIN ||
      schema !== SQLITE_PREVIEW_SCHEMA
    ) {
      throw new Error('sqlitepreview_backup_identity_mismatch');
    }
    const games = db.prepare('SELECT workspace_id, generation, id, folder_id FROM games').all() as Array<{
      workspace_id: string;
      generation: number;
      id: string;
      folder_id: string | null;
    }>;
    for (const game of games) {
      if (game.workspace_id !== spaceId || String(game.generation) !== generation) {
        throw new Error('sqlitepreview_backup_business_mismatch');
      }
      const source = db
        .prepare('SELECT raw_pgn FROM game_sources WHERE workspace_id = ? AND generation = ? AND game_id = ?')
        .get(game.workspace_id, game.generation, game.id) as { raw_pgn?: string } | undefined;
      if (!source?.raw_pgn) throw new Error('sqlitepreview_backup_business_mismatch');
      if (game.folder_id) {
        const folder = db
          .prepare('SELECT id FROM game_folders WHERE workspace_id = ? AND generation = ? AND id = ?')
          .get(game.workspace_id, game.generation, game.folder_id);
        if (!folder) throw new Error('sqlitepreview_backup_business_mismatch');
      }
    }
    return { spaceId, generation, owner, origin };
  } finally {
    db.close();
  }
}

async function snapshotSource(sourceDb: string, candidate: string): Promise<void> {
  if (!(await pathExists(sourceDb))) throw new Error('sqlitepreview_backup_source_missing');
  const source = new DatabaseSync(sourceDb);
  try {
    source.exec('PRAGMA foreign_keys = ON');
    source.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    source.exec(`VACUUM INTO '${candidate.replace(/'/g, "''")}'`);
  } finally {
    source.close();
  }
  await syncPath(candidate);
}

/**
 * Node qualification path for generation backup.
 * Uses VACUUM INTO after a checkpoint. Android Online Backup stays unqualified.
 * A failed candidate never replaces the last valid copy.
 * File and directory fsync are attempted on this Node path only.
 */
export async function publishGenerationBackup(input: {
  root: string;
  sourceDb: string;
  spaceId: string;
  generation: string;
  id: string;
  faults?: BackupFaults;
}): Promise<BackupManifest> {
  assertSafeId(input.id);
  await mkdir(input.root, { recursive: true });
  return withPublishLock(input.root, async () => {
    if (await pathExists(join(input.root, 'publish.journal.json'))) {
      throw new Error('sqlitepreview_backup_interrupted');
    }
    const catalog = await readCatalog(input.root);
    if (catalog.currentId) await readPublishedBackup(input.root, catalog.currentId);
    if (catalog.previousId) await readPublishedBackup(input.root, catalog.previousId);
    if (await pathExists(join(input.root, input.id))) throw new Error('sqlitepreview_backup_id_exists');
    if (!(await pathExists(input.sourceDb))) throw new Error('sqlitepreview_backup_source_missing');

    const candidateDir = join(input.root, `candidate-${input.id}-${randomBytes(4).toString('hex')}`);
    await mkdir(candidateDir, { recursive: false });
    await writeJournal(input.root, { id: input.id, phase: 'candidate', candidateDir });
    try {
      const candidate = join(candidateDir, 'snapshot.db');
      await snapshotSource(input.sourceDb, candidate);
      await input.faults?.afterSnapshot?.();
      const identity = validateSnapshot(candidate, input.spaceId, input.generation);
      const bytes = await readFile(candidate);
      if (bytes.length === 0) throw new Error('sqlitepreview_backup_empty');
      const manifest: BackupManifest = {
        id: input.id,
        spaceId: identity.spaceId,
        generation: identity.generation,
        owner: identity.owner,
        origin: identity.origin,
        bytes: bytes.length,
        sha256: sha256(bytes),
        previousId: catalog.currentId,
      };
      const manifestPath = join(candidateDir, 'manifest.json');
      const manifestHandle = await open(manifestPath, 'wx');
      try {
        await manifestHandle.writeFile(`${JSON.stringify(manifest)}\n`);
        await manifestHandle.sync();
      } finally {
        await manifestHandle.close();
      }
      await syncDir(candidateDir);
      await input.faults?.afterManifest?.();

      const published = join(input.root, input.id);
      await rename(candidateDir, published);
      await syncDir(input.root);
      await writeJournal(input.root, { id: input.id, phase: 'published', candidateDir: published });
      await input.faults?.afterPublish?.();

      const next: Catalog = { currentId: input.id, previousId: catalog.currentId };
      await writeCatalog(input.root, next);
      await input.faults?.afterCatalogTemp?.();
      await clearJournal(input.root);
      return manifest;
    } catch (error) {
      const stillCatalog = await readCatalog(input.root);
      if (stillCatalog.currentId === catalog.currentId && stillCatalog.previousId === catalog.previousId) {
        await rm(candidateDir, { recursive: true, force: true });
        if (!(await pathExists(join(input.root, input.id)))) await clearJournal(input.root);
      }
      throw error;
    }
  });
}

export async function readPublishedBackup(root: string, id: string): Promise<BackupManifest> {
  assertSafeId(id);
  const manifest = JSON.parse(await readFile(join(root, id, 'manifest.json'), 'utf8')) as BackupManifest;
  if (manifest.id !== id) throw new Error('sqlitepreview_backup_digest_mismatch');
  const bytes = await readFile(join(root, id, 'snapshot.db'));
  if (bytes.length !== manifest.bytes || sha256(bytes) !== manifest.sha256) {
    throw new Error('sqlitepreview_backup_digest_mismatch');
  }
  validateSnapshot(join(root, id, 'snapshot.db'), manifest.spaceId, manifest.generation);
  return manifest;
}

async function writeExclusive(path: string, bytes: Buffer): Promise<void> {
  const handle = await open(path, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, 0o600);
  try {
    await handle.writeFile(bytes);
    await handle.sync();
  } finally {
    await handle.close();
  }
}

export async function restoreGenerationToQuarantine(input: {
  root: string;
  backupId: string;
  quarantineDb: string;
  expectedSpaceId?: string;
  expectedGeneration?: string;
  forbiddenPaths?: string[];
}): Promise<BackupManifest> {
  const manifest = await readPublishedBackup(input.root, input.backupId);
  if (input.expectedSpaceId && manifest.spaceId !== input.expectedSpaceId) {
    throw new Error('sqlitepreview_restore_identity_mismatch');
  }
  if (input.expectedGeneration && manifest.generation !== input.expectedGeneration) {
    throw new Error('sqlitepreview_restore_identity_mismatch');
  }
  const quarantine = resolve(input.quarantineDb);
  const forbidden = new Set(
    [join(input.root, input.backupId, 'snapshot.db'), ...(input.forbiddenPaths ?? [])].map((path) => resolve(path)),
  );
  if (forbidden.has(quarantine)) throw new Error('sqlitepreview_restore_alias');
  if (await pathExists(quarantine)) throw new Error('sqlitepreview_restore_quarantine_exists');
  await mkdir(dirname(quarantine), { recursive: true });
  const bytes = await readFile(join(input.root, input.backupId, 'snapshot.db'));
  if (sha256(bytes) !== manifest.sha256) throw new Error('sqlitepreview_restore_digest_mismatch');
  await writeExclusive(quarantine, bytes);
  const again = await readFile(quarantine);
  if (sha256(again) !== manifest.sha256) throw new Error('sqlitepreview_restore_digest_mismatch');
  validateSnapshot(quarantine, manifest.spaceId, manifest.generation);
  return manifest;
}

/**
 * Node restore into an inactive path. The guest probe does not call this.
 * Sessions must already be closed by the caller. A failed switch restores the previous active file.
 */
export async function restoreGenerationToActive(input: {
  root: string;
  backupId: string;
  activeDb: string;
  expectedSpaceId: string;
  expectedGeneration: string;
}): Promise<BackupManifest> {
  const quarantine = `${input.activeDb}.quarantine-${randomBytes(4).toString('hex')}`;
  const rollback = `${input.activeDb}.pre-restore`;
  const manifest = await restoreGenerationToQuarantine({
    root: input.root,
    backupId: input.backupId,
    quarantineDb: quarantine,
    expectedSpaceId: input.expectedSpaceId,
    expectedGeneration: input.expectedGeneration,
    forbiddenPaths: [input.activeDb, rollback],
  });
  const hadActive = await pathExists(input.activeDb);
  if (hadActive) {
    if (await pathExists(rollback)) throw new Error('sqlitepreview_restore_rollback_exists');
    await rename(input.activeDb, rollback);
    await syncDir(dirname(input.activeDb));
  }
  try {
    await rename(quarantine, input.activeDb);
    await syncDir(dirname(input.activeDb));
    validateSnapshot(input.activeDb, input.expectedSpaceId, input.expectedGeneration);
  } catch (error) {
    if (await pathExists(input.activeDb)) await rm(input.activeDb, { force: true });
    if (hadActive && (await pathExists(rollback))) await rename(rollback, input.activeDb);
    throw error;
  }
  return manifest;
}

export async function catalogState(root: string): Promise<Catalog> {
  return readCatalog(root);
}

export async function resumeInterruptedPublication(root: string): Promise<Catalog> {
  return withPublishLock(root, async () => {
    const journalPath = join(root, 'publish.journal.json');
    if (!(await pathExists(journalPath))) return readCatalog(root);
    const journal = JSON.parse(await readFile(journalPath, 'utf8')) as Journal;
    const catalog = await readCatalog(root);
    if (catalog.currentId === journal.id) {
      await readPublishedBackup(root, journal.id);
      await clearJournal(root);
      return catalog;
    }
    if (journal.phase === 'candidate') {
      await rm(journal.candidateDir, { recursive: true, force: true });
      await clearJournal(root);
      return catalog;
    }
    if (journal.phase === 'published' && (await pathExists(join(root, journal.id, 'snapshot.db')))) {
      const manifest = await readPublishedBackup(root, journal.id);
      const next = { currentId: manifest.id, previousId: catalog.currentId };
      await writeCatalog(root, next);
      await clearJournal(root);
      return next;
    }
    throw new Error('sqlitepreview_backup_interrupted');
  });
}

export async function removeFailedCandidate(root: string, id: string): Promise<void> {
  assertSafeId(id);
  if (await pathExists(join(root, 'publish.journal.json'))) {
    throw new Error('sqlitepreview_backup_interrupted');
  }
  const catalog = await readCatalog(root);
  if (catalog.currentId === id || catalog.previousId === id) {
    throw new Error('sqlitepreview_backup_referenced');
  }
  await rm(join(root, `candidate-${id}`), { recursive: true, force: true });
}
