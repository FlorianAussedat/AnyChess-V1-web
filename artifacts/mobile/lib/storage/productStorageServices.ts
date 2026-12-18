/**
 * Lot 02C pass 5 — coherent per-workspace storage service factory.
 *
 * Product screens still use historical AsyncStorage singletons until activation.
 * Isolated rehearsal / synthetic fixtures must obtain every engine from one
 * factory so library, corpus, score and preferences share the same owner epoch.
 */
import type { KeyValueStorage } from './KeyValueStorage.ts';
import type { OpeningsSqlDatabase } from '../openingsSqlite/OpeningsSqliteDatabase.ts';
import { GameLibraryStore } from '../gameLibrary/GameLibraryStore.ts';
import { OpeningsCorpusKeyValueStorage } from '../openingsSqlite/OpeningsCorpusKeyValueStorage.ts';
import {
  getCombinedBusyLock,
  runStorageExclusive,
  type StorageExclusiveKind,
} from './storageCoordination.ts';
import { libraryAdmissionBusy } from '../gameLibrary/sqlite/legacyAccess.ts';

export type ProductStorageBundle = {
  owner: string;
  kv: KeyValueStorage;
  db: OpeningsSqlDatabase;
  library: GameLibraryStore;
  corpus: OpeningsCorpusKeyValueStorage;
  /** Retire every bound handle after an epoch / owner change. */
  invalidate: () => void;
};

/**
 * Build a published/rehearsal bundle. Refuses when a competing exclusive
 * storage operation is already held (partial restore must stay opaque).
 */
export async function createPublishedStorageBundle(
  port: {
    owner: string;
    kv: KeyValueStorage;
    db: OpeningsSqlDatabase;
    reopen: () => Promise<OpeningsSqlDatabase>;
  },
  kind: 'fixture' | 'rehearsal' | 'preview' = 'rehearsal',
): Promise<ProductStorageBundle> {
  const busy = getCombinedBusyLock();
  if (busy || libraryAdmissionBusy()) {
    throw Object.assign(new Error('storage_busy:bundle'), { heldBy: busy });
  }
  const library =
    kind === 'rehearsal'
      ? await GameLibraryStore.forWorkspaceRehearsal(port)
      : kind === 'preview'
        ? await GameLibraryStore.forPublishedPreview(port)
        : await GameLibraryStore.forPublishedFixture(port.db, port.owner, port.kv);
  const corpus = new OpeningsCorpusKeyValueStorage(port.kv, async () => port.db);
  const { setActiveGameLibraryStore } = await import('../gameLibrary/activeLibraryStore.ts');
  setActiveGameLibraryStore(library);
  return {
    owner: port.owner,
    kv: port.kv,
    db: port.db,
    library,
    corpus,
    invalidate() {
      const published = (library as unknown as { published?: { retire: () => void } }).published;
      published?.retire();
      setActiveGameLibraryStore(null);
    },
  };
}

/** Guard for product writers that must not race an exclusive restore/migration. */
export function assertStorageWritable(context: string): void {
  const busy = getCombinedBusyLock();
  if (busy) {
    throw Object.assign(new Error(`storage_busy:${busy.kind}`), {
      context,
      heldBy: busy,
    });
  }
  if (libraryAdmissionBusy()) {
    throw Object.assign(new Error('storage_busy:library_admission'), { context });
  }
}

export async function withProductExclusive<T>(
  kind: StorageExclusiveKind,
  ownerId: string | null,
  fn: () => Promise<T>,
  opts?: { kv?: KeyValueStorage; db?: OpeningsSqlDatabase | null },
): Promise<T> {
  return runStorageExclusive(kind, ownerId, async () => fn(), {
    liveStorage: opts?.kv,
    db: opts?.db,
  });
}
