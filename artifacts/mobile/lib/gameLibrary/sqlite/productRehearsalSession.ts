/**
 * Lot 02C pass 6 — boot the isolated product-rehearsal package onto real
 * AnyChess screens with a published SQLite library.
 *
 * Never runs on Stable / Preview / Dev. Does not flip ANDROID_PRODUCT_REHEARSAL.
 * Does not build an APK, touch Storage Lab, or talk to Supabase.
 */
import type { OpeningsSqlDatabase } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import type { KeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { StorageKeys } from '../../storage/StorageKeys.ts';
import { CLOUD_ACTIVE_USER_KEY } from '../../cloud/syncableKeys.ts';
import { createSqliteGameLibraryRepository } from './createSqliteGameLibrary.ts';
import { readControl, recordWorkspace } from '../../openingsSqlite/workspaceControl.ts';
import { libraryRoute, migrateSynthetic } from './migrationCoordinator.ts';
import { sourceKey } from './migrationSource.ts';
import {
  isProductRehearsalRuntime,
  rehearsalKind,
} from './isolatedRuntime.ts';
import {
  createPublishedStorageBundle,
  type ProductStorageBundle,
} from '../../storage/productStorageServices.ts';
import { buildAnonymizedRehearsalReport, rememberVerify, verifyIndependentlyAfterReopen } from './physicalRehearsal.ts';

const REHEARSAL_OWNER = 'guest';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

/** Tiny synthetic library — valid historical shape, no real user content. */
function syntheticLibraryJson(gameCount = 8): string {
  const folder = (id: string, parentId: string | null) => ({
    id,
    name: id,
    parentId,
    createdAt: 1,
    updatedAt: 2,
    extension: null,
  });
  const games = Array.from({ length: gameCount }, (_, i) => {
    const white = `White_${i}`;
    const black = `Black_${i}`;
    const rawPgn = [
      `[Event "Rehearsal ${i}"]`,
      `[White "${white}"]`,
      `[Black "${black}"]`,
      `[Result "*"]`,
      '',
      '1. e4 e5 2. Nf3 Nc6 *',
    ].join('\n');
    return {
      id: `rehearsal-g${i}`,
      displayName: `Rehearsal ${i}`,
      fingerprint: `${white}|${black}|*|Rehearsal ${i}|${START}|e4 e5 Nf3 Nc6`,
      headers: {
        white,
        black,
        result: '*',
        event: `Rehearsal ${i}`,
        date: `2024.01.${String((i % 28) + 1).padStart(2, '0')}`,
      },
      initialFen: START,
      moves: [
        {
          ply: 1,
          san: 'e4',
          fenAfter: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',
        },
        {
          ply: 2,
          san: 'e5',
          fenAfter: 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2',
        },
        {
          ply: 3,
          san: 'Nf3',
          fenAfter: 'rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2',
        },
        {
          ply: 4,
          san: 'Nc6',
          fenAfter: 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3',
        },
      ],
      hasVariations: false,
      folderId: 'child',
      source: {
        fileName: `rehearsal-${i}.pgn`,
        importedAt: 1_700_000_000_000 + i,
        rawPgn,
      },
      revision: 1,
      platform: 'pgn',
      externalId: null,
      unknownFields: null,
      annotations: null,
    };
  });
  return JSON.stringify({
    version: 2,
    folders: [folder('child', 'root'), folder('root', null)],
    games,
    syncDeletedIds: [],
    future: null,
  });
}

export type ProductRehearsalSessionReport = {
  kind: 'anychess.product-rehearsal.session.v1';
  attached: boolean;
  owner: string;
  generation: string | null;
  migrated: boolean;
  skippedReason: string | null;
};

let sessionBundle: ProductStorageBundle | null = null;

export function getProductRehearsalBundle(): ProductStorageBundle | null {
  return sessionBundle;
}

/**
 * Attach a published SQLite library to product screens when running inside the
 * isolated rehearsal package. No-op on every distributed variant.
 */
export async function ensureProductRehearsalSession(opts?: {
  kv?: KeyValueStorage;
  openDb?: () => Promise<OpeningsSqlDatabase>;
  reopen?: () => Promise<OpeningsSqlDatabase>;
  gameCount?: number;
}): Promise<ProductRehearsalSessionReport> {
  if (!isProductRehearsalRuntime()) {
    return {
      kind: 'anychess.product-rehearsal.session.v1',
      attached: false,
      owner: REHEARSAL_OWNER,
      generation: null,
      migrated: false,
      skippedReason: 'not_product_rehearsal_runtime',
    };
  }

  const { defaultKeyValueStorage } = await import('../../storage/AsyncKeyValueStorage.ts');
  const { getOpeningsSqliteDb, resetOpeningsSqliteSingletonForTests } = await import(
    '../../openingsSqlite/openingsDbSingleton.ts'
  );
  const kv = opts?.kv ?? defaultKeyValueStorage;
  const openDb = opts?.openDb ?? getOpeningsSqliteDb;
  let db = await openDb();
  const reopen =
    opts?.reopen ??
    (async () => {
      await resetOpeningsSqliteSingletonForTests();
      db = await openDb();
      return db;
    });

  // Refuse if somehow a non-rehearsal kind is resolved.
  const kind = rehearsalKind(kv);
  if (kind !== 'android_product_rehearsal' && kind !== 'node') {
    return {
      kind: 'anychess.product-rehearsal.session.v1',
      attached: false,
      owner: REHEARSAL_OWNER,
      generation: null,
      migrated: false,
      skippedReason: `rehearsal_kind_refused:${kind}`,
    };
  }

  const { ensureGameLibrarySchema } = await import('./ensureGameLibrarySchema.ts');
  await ensureGameLibrarySchema(db);

  const fixture = await db.getFirst<{ value: string }>(
    "SELECT value FROM meta WHERE key='fixture.02c'",
  );
  if (fixture?.value !== 'isolated') {
    await db.run(
      "INSERT INTO meta (key, value) VALUES ('fixture.02c', 'isolated') ON CONFLICT(key) DO UPDATE SET value=excluded.value",
    );
  }
  const control = await readControl(db);
  if (!control) {
    await recordWorkspace(db, null, REHEARSAL_OWNER, null);
  } else if (control.owner !== REHEARSAL_OWNER || control.pending) {
    throw Object.assign(new Error('rehearsal_owner_mismatch'), { control });
  }
  if ((await kv.getItem(StorageKeys.schemaVersion.key)) == null) {
    await kv.setItem(StorageKeys.schemaVersion.key, '2');
  }
  if ((await kv.getItem(CLOUD_ACTIVE_USER_KEY)) == null) {
    await kv.setItem(CLOUD_ACTIVE_USER_KEY, REHEARSAL_OWNER);
  }

  let migrated = false;
  let route = await db.withTransaction((tx) => libraryRoute(tx, REHEARSAL_OWNER));
  if (route.backend !== 'sqlite_v1') {
    // Full repository bootstrap is only valid while the historical backend is still active.
    await createSqliteGameLibraryRepository(db);
    if ((await kv.getItem(sourceKey)) == null) {
      await kv.setItem(sourceKey, syntheticLibraryJson(opts?.gameCount ?? 8));
    }
    await migrateSynthetic({
      owner: REHEARSAL_OWNER,
      kv,
      db,
      reopen: async () => {
        db = await reopen();
        return db;
      },
      labKind: 'android_product_rehearsal',
    });
    migrated = true;
    route = await db.withTransaction((tx) => libraryRoute(tx, REHEARSAL_OWNER));
  }

  const bundle = await createPublishedStorageBundle(
    {
      owner: REHEARSAL_OWNER,
      kv,
      db,
      reopen: async () => {
        db = await reopen();
        return db;
      },
    },
    'rehearsal',
  );
  sessionBundle = bundle;

  const verify = await verifyIndependentlyAfterReopen(db, REHEARSAL_OWNER);
  rememberVerify(verify);
  buildAnonymizedRehearsalReport();

  return {
    kind: 'anychess.product-rehearsal.session.v1',
    attached: true,
    owner: REHEARSAL_OWNER,
    generation: route.generation,
    migrated,
    skippedReason: null,
  };
}

/** Drop the injected store — used by tests and session teardown. */
export function clearProductRehearsalSession(): void {
  try {
    sessionBundle?.invalidate();
  } catch {
    /* ignore */
  }
  sessionBundle = null;
}
