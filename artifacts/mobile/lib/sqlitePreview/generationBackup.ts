import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type BackupManifest = {
  id: string;
  spaceId: string;
  generation: string;
  bytes: number;
  sha256: string;
  previousId: string | null;
};

type Catalog = {
  currentId: string | null;
  previousId: string | null;
};

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

async function readCatalog(root: string): Promise<Catalog> {
  try {
    const raw = await readFile(join(root, 'catalog.json'), 'utf8');
    if (!raw.trim()) throw new Error('sqlitepreview_backup_catalog_unknown');
    return JSON.parse(raw) as Catalog;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { currentId: null, previousId: null };
    throw error;
  }
}

async function writeCatalog(root: string, catalog: Catalog): Promise<void> {
  const target = join(root, 'catalog.json');
  const temp = join(root, 'catalog.json.tmp');
  await writeFile(temp, `${JSON.stringify(catalog)}\n`);
  await rename(temp, target);
}

/**
 * Node qualification path for generation backup.
 * Uses VACUUM INTO after a checkpoint. Android Online Backup stays unqualified
 * until a later device build. A failed candidate never replaces the last valid copy.
 */
export async function publishGenerationBackup(input: {
  root: string;
  sourceDb: string;
  spaceId: string;
  generation: string;
  id: string;
}): Promise<BackupManifest> {
  await mkdir(input.root, { recursive: true });
  const catalog = await readCatalog(input.root);
  const candidateDir = join(input.root, `candidate-${input.id}`);
  await mkdir(candidateDir, { recursive: false });
  const candidate = join(candidateDir, 'snapshot.db');
  const source = new DatabaseSync(input.sourceDb);
  try {
    source.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    source.exec(`VACUUM INTO '${candidate.replace(/'/g, "''")}'`);
  } finally {
    source.close();
  }
  const check = new DatabaseSync(candidate, { readOnly: true });
  try {
    const integrity = check.prepare('PRAGMA integrity_check').get() as { integrity_check?: string };
    if (integrity?.integrity_check !== 'ok') throw new Error('sqlitepreview_backup_integrity');
  } finally {
    check.close();
  }
  const bytes = await readFile(candidate);
  const manifest: BackupManifest = {
    id: input.id,
    spaceId: input.spaceId,
    generation: input.generation,
    bytes: bytes.length,
    sha256: sha256(bytes),
    previousId: catalog.currentId,
  };
  const published = join(input.root, input.id);
  await rename(candidateDir, published);
  await writeFile(join(published, 'manifest.json'), `${JSON.stringify(manifest)}\n`);
  await writeCatalog(input.root, { currentId: input.id, previousId: catalog.currentId });
  return manifest;
}

export async function readPublishedBackup(root: string, id: string): Promise<BackupManifest> {
  const manifest = JSON.parse(await readFile(join(root, id, 'manifest.json'), 'utf8')) as BackupManifest;
  const bytes = await readFile(join(root, id, 'snapshot.db'));
  if (bytes.length !== manifest.bytes || sha256(bytes) !== manifest.sha256) {
    throw new Error('sqlitepreview_backup_digest_mismatch');
  }
  return manifest;
}

export async function restoreGenerationToQuarantine(input: {
  root: string;
  backupId: string;
  quarantineDb: string;
}): Promise<BackupManifest> {
  const manifest = await readPublishedBackup(input.root, input.backupId);
  const bytes = await readFile(join(input.root, input.backupId, 'snapshot.db'));
  await writeFile(input.quarantineDb, bytes);
  const check = new DatabaseSync(input.quarantineDb, { readOnly: true });
  try {
    const integrity = check.prepare('PRAGMA integrity_check').get() as { integrity_check?: string };
    if (integrity?.integrity_check !== 'ok') throw new Error('sqlitepreview_restore_integrity');
  } finally {
    check.close();
  }
  const again = await readFile(input.quarantineDb);
  if (sha256(again) !== manifest.sha256) throw new Error('sqlitepreview_restore_digest_mismatch');
  return manifest;
}

export async function catalogState(root: string): Promise<Catalog> {
  return readCatalog(root);
}

export async function removeFailedCandidate(root: string, id: string): Promise<void> {
  await rm(join(root, `candidate-${id}`), { recursive: true, force: true });
  await stat(root);
}
