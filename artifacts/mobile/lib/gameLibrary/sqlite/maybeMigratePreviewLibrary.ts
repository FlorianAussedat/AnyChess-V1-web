/**
 * Preview startup hook for controlled SQLite library migration.
 * Default path is a no-op: compile-time flags stay false and the device record
 * stays disarmed until an explicit Preview arm + restart.
 */
import type { OpeningsSqlDatabase as Db } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import type { KeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { migrateExistingLibrary } from './migrateExistingLibrary.ts';
import { libraryRoute } from './migrationCoordinator.ts';
import { isPreviewLibrarySqliteMigrateEnabled } from './previewLibrarySqliteActivation.ts';

export type PreviewMigrateOutcome =
  | { status: 'skipped'; reason: 'flag_off' | 'already_sqlite' | 'not_preview' }
  | { status: 'migrated'; backend: string; generation: string | null };

export async function maybeMigratePreviewLibrary(input: {
  db: Db;
  kv: KeyValueStorage;
  owner: string;
  reopen: () => Promise<Db>;
}): Promise<PreviewMigrateOutcome> {
  if (!isPreviewLibrarySqliteMigrateEnabled()) {
    return { status: 'skipped', reason: 'flag_off' };
  }
  const route = await input.db.withTransaction((tx) => libraryRoute(tx, input.owner));
  if (route.backend === 'sqlite_v1') {
    const { bindPreviewPublishedLibrary } = await import('./bindPreviewPublishedLibrary.ts');
    await bindPreviewPublishedLibrary(input);
    return { status: 'skipped', reason: 'already_sqlite' };
  }
  const published = await migrateExistingLibrary({
    db: input.db,
    kv: input.kv,
    owner: input.owner,
    reopen: input.reopen,
    labKind: 'android_preview_isolated',
  });
  // migrateSynthetic closes and reopens the handle before publish.
  const db = await input.reopen();
  const { bindPreviewPublishedLibrary } = await import('./bindPreviewPublishedLibrary.ts');
  await bindPreviewPublishedLibrary({ ...input, db });
  return {
    status: 'migrated',
    backend: published.backend,
    generation: published.generation,
  };
}
