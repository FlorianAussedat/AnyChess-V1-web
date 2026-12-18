/**
 * After a successful Preview SQLite publication, bind product screens to the
 * published store. Default flags stay OFF — this is a no-op until activation.
 * Never stamps `fixture.02c` and never enters the Rehearsal session.
 */
import type { OpeningsSqlDatabase as Db } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import type { KeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { createPublishedStorageBundle } from '../../storage/productStorageServices.ts';
import { libraryRoute } from './migrationCoordinator.ts';
import { resolveMigrationKeyValueStorage } from './migrationKv.ts';
import { isPreviewPublishedLibraryRuntime } from './publishedAdmission.ts';
import {
  previewScorePort,
  setPreviewPublishedPort,
} from './previewPublishedSession.ts';

export type PreviewPublishedBind =
  | { attached: false; reason: 'flag_off' | 'not_published' }
  | { attached: true; games: number };

export async function bindPreviewPublishedLibrary(port: {
  db: Db;
  kv: KeyValueStorage;
  owner: string;
  reopen: () => Promise<Db>;
}): Promise<PreviewPublishedBind> {
  if (!isPreviewPublishedLibraryRuntime()) {
    return { attached: false, reason: 'flag_off' };
  }
  const kv = resolveMigrationKeyValueStorage(port.kv);
  const route = await port.db.withTransaction((tx) => libraryRoute(tx, port.owner));
  if (route.backend !== 'sqlite_v1') {
    return { attached: false, reason: 'not_published' };
  }
  const recovery = {
    owner: port.owner,
    kv,
    get db() {
      return port.db;
    },
    reopen: port.reopen,
    score: previewScorePort(),
  };
  const bundle = await createPublishedStorageBundle(recovery, 'preview');
  setPreviewPublishedPort(recovery);
  const counts = await bundle.library.libraryCounts();
  return { attached: true, games: counts.games };
}
