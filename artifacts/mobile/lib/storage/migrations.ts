/**
 * Ordered app-level storage migrations.
 *
 * Existing on-disk data predating the schema stamp is treated as version 0.
 * v0 → v1 only introduces the version key — no payload rewrites — so current
 * repertoires / records / preferences keep working unchanged.
 *
 * v1 → v2 switches openings corpus to SQLite. Preview users explicitly accepted
 * a clean local reset of openings/stats/mastery (remote cloud data untouched).
 *
 * Document-level migrations (e.g. repertoire v1 → v2) remain in their stores.
 */
import type { StorageMigration } from './schemaVersion.ts';
import {
  wipeLegacyOpeningsAsyncStorageKeys,
  wipeLegacyOpeningsFromNativeAsyncStorage,
} from '../openingsSqlite/wipeLegacyOpeningsKv.ts';
import { getOpeningsSqliteDb } from '../openingsSqlite/openingsDbSingleton.ts';
import { clearOpeningsCorpus } from '../openingsSqlite/openingsCorpus.ts';
import {
  defaultKeyValueStorage,
  rawAsyncKeyValueStorage,
} from './AsyncKeyValueStorage.ts';

export const STORAGE_MIGRATIONS: readonly StorageMigration[] = [
  {
    from: 0,
    to: 1,
    async migrate() {
      // Schema registry introduction — keys and shapes are already current.
    },
  },
  {
    from: 1,
    to: 2,
    async migrate(storage) {
      // Silent native wipe — never notifyWrite (would push empty docs / tombstones).
      await wipeLegacyOpeningsFromNativeAsyncStorage();
      // Production uses the SQLite façade (or raw adapter). Never wipe those via
      // KeyValue remove/update — that would emit sync mutations. Memory harnesses only.
      if (
        storage !== defaultKeyValueStorage &&
        storage !== rawAsyncKeyValueStorage
      ) {
        await wipeLegacyOpeningsAsyncStorageKeys(storage);
      }
      const db = await getOpeningsSqliteDb();
      await clearOpeningsCorpus(db);
      // Schema stamp is written by runStorageMigrations AFTER this step —
      // subsequent launches at v2 skip this block entirely (idempotent).
    },
  },
];
