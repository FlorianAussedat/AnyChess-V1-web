/**
 * Real (non-lab-synth) migration entry point.
 *
 * Reuses the journaled 02C engine (`migrateSynthetic`) after validating that
 * the KV source parses as a product historical library. Node / Storage Lab /
 * Product Rehearsal keep the synthetic seal. Preview may migrate a real
 * install when `labKind: 'android_preview_isolated'` and the reviewed flag
 * are on. Dev and Stable still fail `synthetic_only`. Sources are never deleted.
 */
import { migrateSynthetic, type Port } from './migrationCoordinator.ts';
import { resolveMigrationKeyValueStorage } from './migrationKv.ts';
import { inventory, source, sourceKey } from './migrationSource.ts';

export type ExistingLibraryProbe = {
  key: string;
  gameCount: number;
  folderCount: number;
  deletedCount: number;
  sourceUtf8Bytes: number;
  digest: string;
  parkedSpaces: number;
  backupKeys: number;
};

/** Inspect the live KV game-library document without migrating. */
export async function probeExistingLibrary(port: Pick<Port, 'kv'>): Promise<ExistingLibraryProbe> {
  const kv = resolveMigrationKeyValueStorage(port.kv);
  const inv = await inventory(kv);
  const parsed = await source(kv);
  const lib = parsed.lib!;
  return {
    key: sourceKey,
    gameCount: lib.games.length,
    folderCount: lib.folders.length,
    deletedCount: lib.deleted?.length ?? 0,
    sourceUtf8Bytes: parsed.sourceUtf8Bytes,
    digest: parsed.digest,
    parkedSpaces: inv.parked.length,
    backupKeys: inv.backups.length,
  };
}

/**
 * Copy an existing product library from KV into a published SQLite generation.
 * Identical durability rules to `migrateSynthetic`; named for product proofs.
 */
export async function migrateExistingLibrary(port: Port) {
  await probeExistingLibrary(port);
  return migrateSynthetic(port);
}
