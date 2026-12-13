/**
 * Physical force-stop recipe helpers. Uses durable AsyncStorage KV so journal
 * and source survive process death. Simulated disk_full is separate.
 */
import { StorageKeys } from '../storage/StorageKeys.ts';
import { CLOUD_ACTIVE_USER_KEY } from '../cloud/syncableKeys.ts';
import { sourceKey } from '../gameLibrary/sqlite/migrationSource.ts';
import {
  migrateSynthetic,
  libraryRoute,
  type Point,
} from '../gameLibrary/sqlite/migrationCoordinator.ts';
import { syntheticLibrary } from './syntheticLibrary.ts';
import { createAsyncStorageLabKv } from './asyncLabKv.ts';
import { openNativeStorageLab } from './nativeSession.ts';
import { isStorageLabRuntime } from './environment.ts';

export const FORCED_CLOSE_OWNER = 'guest';
export const FORCED_CLOSE_SIZE = 202;
const ARM_FLAG = 'anychess.storagelab.forced_close.armed';
const STAGE_FLAG = 'anychess.storagelab.forced_close.stage';
const CURSOR_FLAG = 'anychess.storagelab.forced_close.cursor';

export type ForcedCloseStatus = {
  armed: boolean;
  lastStage: string | null;
  lastCursor: number | null;
  backend: string | null;
  games: number | null;
  integrityCheck: string | null;
  digests: { source: string | null; target: string | null };
};

async function flagKv() {
  const AsyncStorage = (await import('@react-native-async-storage/async-storage')).default;
  return {
    async get(key: string) {
      return AsyncStorage.getItem(key);
    },
    async set(key: string, value: string) {
      await AsyncStorage.setItem(key, value);
    },
    async clearFlags() {
      await AsyncStorage.multiRemove([ARM_FLAG, STAGE_FLAG, CURSOR_FLAG]);
    },
  };
}

export async function readForcedCloseStatus(): Promise<ForcedCloseStatus> {
  if (!isStorageLabRuntime()) throw new Error('storage_lab_runtime_required');
  const flags = await flagKv();
  const armed = (await flags.get(ARM_FLAG)) === '1';
  const lastStage = await flags.get(STAGE_FLAG);
  const cursorRaw = await flags.get(CURSOR_FLAG);
  let backend: string | null = null;
  let games: number | null = null;
  let integrityCheck: string | null = null;
  let digests = { source: null as string | null, target: null as string | null };
  try {
    const session = await openNativeStorageLab(FORCED_CLOSE_OWNER, { reset: false });
    try {
      const route = await libraryRoute(session.db, FORCED_CLOSE_OWNER).catch(() => null);
      backend = route?.backend ?? null;
      games =
        (await session.db.getFirst<{ n: number }>('SELECT COUNT(*) n FROM games'))?.n ?? null;
      integrityCheck =
        (await session.db.getFirst<{ integrity_check: string }>('PRAGMA integrity_check'))
          ?.integrity_check ?? null;
      const pub = await session.db.getFirst<{ digests_json: string }>(
        "SELECT digests_json FROM migration_operations WHERE owner_id=? AND state='published' ORDER BY target_generation DESC LIMIT 1",
        [FORCED_CLOSE_OWNER],
      );
      if (pub?.digests_json) {
        const parsed = JSON.parse(pub.digests_json) as {
          sourceDocumentSha256?: string;
          targetGenerationSha256?: string;
        };
        digests = {
          source: parsed.sourceDocumentSha256 ?? null,
          target: parsed.targetGenerationSha256 ?? null,
        };
      }
    } finally {
      await session.close().catch(() => {});
    }
  } catch {
    // DB may not exist yet before prepare.
  }
  return {
    armed,
    lastStage,
    lastCursor: cursorRaw != null ? Number(cursorRaw) : null,
    backend,
    games,
    integrityCheck,
    digests,
  };
}

/**
 * Arms a 202-game migration and runs until after_commit, then holds so the
 * operator can force-stop. Journal + source live in AsyncStorage.
 */
export async function prepareAndHoldForcedClose(opts: {
  holdMs?: number;
  onStage?: (stage: Point, cursor: number) => void;
}): Promise<{ heldAt: Point; cursor: number }> {
  if (!isStorageLabRuntime()) throw new Error('storage_lab_runtime_required');
  const flags = await flagKv();
  await flags.clearFlags();
  await flags.set(ARM_FLAG, '1');

  const kv = await createAsyncStorageLabKv();
  await kv.setItem(StorageKeys.schemaVersion.key, '2');
  await kv.setItem(CLOUD_ACTIVE_USER_KEY, FORCED_CLOSE_OWNER);
  await kv.inject(sourceKey, JSON.stringify(syntheticLibrary(FORCED_CLOSE_SIZE)));
  kv.locked = true;

  const session = await openNativeStorageLab(FORCED_CLOSE_OWNER, { reset: true });
  let heldAt: Point | null = null;
  let heldCursor = 0;
  const holdMs = opts.holdMs ?? 120_000;

  try {
    const migration = migrateSynthetic({
      owner: FORCED_CLOSE_OWNER,
      kv,
      db: session.db,
      labKind: 'android_storage_lab',
      reopen: session.reopen,
      point: async (stage, cursor) => {
        opts.onStage?.(stage, cursor);
        await flags.set(STAGE_FLAG, stage);
        await flags.set(CURSOR_FLAG, String(cursor));
        if (stage === 'after_commit' && heldAt == null) {
          heldAt = stage;
          heldCursor = cursor;
          // Hold so the operator can force-stop while the process is still mid-flight.
          await new Promise((r) => setTimeout(r, holdMs));
        }
      },
    });
    // Race: either migration finishes (operator waited) or hold elapsed.
    await migration;
    return { heldAt: heldAt ?? 'after_commit', cursor: heldCursor };
  } finally {
    await session.close().catch(() => {});
  }
}

/** Resume after force-stop / relaunch using the durable KV + existing DB. */
export async function resumeForcedCloseMigration(opts: {
  onStage?: (stage: Point, cursor: number) => void;
} = {}): Promise<{
  backend: string;
  games: number | null;
  integrityCheck: string | null;
  digests: { source: string | null; target: string | null };
}> {
  if (!isStorageLabRuntime()) throw new Error('storage_lab_runtime_required');
  const flags = await flagKv();
  const kv = await createAsyncStorageLabKv();
  kv.locked = true;
  const session = await openNativeStorageLab(FORCED_CLOSE_OWNER, { reset: false });
  try {
    await migrateSynthetic({
      owner: FORCED_CLOSE_OWNER,
      kv,
      db: session.db,
      labKind: 'android_storage_lab',
      reopen: session.reopen,
      point: async (stage, cursor) => {
        opts.onStage?.(stage, cursor);
        await flags.set(STAGE_FLAG, stage);
        await flags.set(CURSOR_FLAG, String(cursor));
      },
    });
    const route = await libraryRoute(session.db, FORCED_CLOSE_OWNER);
    const games =
      (await session.db.getFirst<{ n: number }>('SELECT COUNT(*) n FROM games'))?.n ?? null;
    const integrityCheck =
      (await session.db.getFirst<{ integrity_check: string }>('PRAGMA integrity_check'))
        ?.integrity_check ?? null;
    const pub = await session.db.getFirst<{ digests_json: string }>(
      "SELECT digests_json FROM migration_operations WHERE owner_id=? AND state='published' ORDER BY target_generation DESC LIMIT 1",
      [FORCED_CLOSE_OWNER],
    );
    let digests = { source: null as string | null, target: null as string | null };
    if (pub?.digests_json) {
      const parsed = JSON.parse(pub.digests_json) as {
        sourceDocumentSha256?: string;
        targetGenerationSha256?: string;
      };
      digests = {
        source: parsed.sourceDocumentSha256 ?? null,
        target: parsed.targetGenerationSha256 ?? null,
      };
    }
    if (
      route.backend === 'sqlite_v1' &&
      games === FORCED_CLOSE_SIZE &&
      integrityCheck === 'ok' &&
      digests.source &&
      digests.target
    ) {
      await flags.clearFlags();
    }
    return { backend: route.backend, games, integrityCheck, digests };
  } finally {
    await session.close().catch(() => {});
  }
}
