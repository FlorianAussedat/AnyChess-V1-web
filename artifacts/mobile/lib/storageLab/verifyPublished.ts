/**
 * Independent verification of an already-published Storage Lab migration.
 * No reset, no new migrateSynthetic — read-only reopen + integrity assertions.
 */
import { sourceKey } from '../gameLibrary/sqlite/migrationSource.ts';
import { sha256Hex } from '../personalBackup/integrity.ts';
import { createAsyncStorageLabKv } from './asyncLabKv.ts';
import { isStorageLabRuntime } from './environment.ts';
import {
  evaluateIntegrityAfterReopen,
  type IntegrityAfterReopenResult,
} from './integrityAfterReopen.ts';
import { openNativeStorageLab } from './nativeSession.ts';
import { readPublishedDigests } from './publishedDigests.ts';
import { FORCED_CLOSE_OWNER, FORCED_CLOSE_SIZE } from './forcedClose.ts';
import { libraryRoute } from '../gameLibrary/sqlite/migrationCoordinator.ts';
import { readLabSqliteFileBytes } from './diskSpace.ts';
import { STORAGE_LAB_DB_NAME } from './constants.ts';

export type VerifyPublishedResult = {
  gitSha?: string | null;
  versionCode?: number | null;
  kind: 'anychess.storage_lab.verify_published.v1';
  passed: boolean;
  owner: string;
  expectedGames: number;
  backend: string | null;
  operationId: string | null;
  published: Awaited<ReturnType<typeof readPublishedDigests>>;
  integrity: IntegrityAfterReopenResult;
  sqliteFiles: Awaited<ReturnType<typeof readLabSqliteFileBytes>>;
  verifiedAt: string;
  note: string;
};

/**
 * Verify the published 202-game forced-close / lab migration currently on device.
 */
export async function verifyPublishedLabMigration(opts?: {
  owner?: string;
  expectedGames?: number;
}): Promise<VerifyPublishedResult> {
  if (!isStorageLabRuntime()) throw new Error('storage_lab_runtime_required');
  const owner = opts?.owner ?? FORCED_CLOSE_OWNER;
  const expectedGames = opts?.expectedGames ?? FORCED_CLOSE_SIZE;

  const kv = await createAsyncStorageLabKv();
  const sourceText = await kv.getItem(sourceKey);
  if (!sourceText) {
    throw new Error('verify_published_source_absent');
  }
  const independentSourceDigest = await sha256Hex(sourceText);

  // Fresh reopen — no reset, no migration.
  const session = await openNativeStorageLab(owner, { reset: false });
  try {
    const route = await libraryRoute(session.db, owner).catch(() => null);
    const prior = await readPublishedDigests(session.db, owner);
    // Close and reopen physically before integrity (same path as recipe).
    await session.close();
    const reopened = await openNativeStorageLab(owner, { reset: false });
    try {
      const published = await readPublishedDigests(reopened.db, owner);
      const op = await reopened.db.getFirst<{ operation_id: string }>(
        "SELECT operation_id FROM migration_operations WHERE owner_id=? AND state='published' ORDER BY target_generation DESC LIMIT 1",
        [owner],
      );
      const integrity = await evaluateIntegrityAfterReopen({
        db: reopened.db,
        owner,
        expectedGames,
        sourceDocumentText: sourceText,
        independentSourceDigest,
        published: {
          source: published.source,
          target: published.target,
          lastBatch: published.lastBatch,
          counters: published.counters,
          generation: published.generation,
        },
        priorTargetDigest: prior.target,
      });
      const sqliteFiles = await readLabSqliteFileBytes(STORAGE_LAB_DB_NAME);
      return {
        kind: 'anychess.storage_lab.verify_published.v1',
        passed: integrity.passed && route?.backend === 'sqlite_v1' && prior.generation === published.generation && prior.source === published.source,
        owner,
        expectedGames,
        backend: route?.backend ?? null,
        operationId: op?.operation_id ?? null,
        published,
        integrity,
        sqliteFiles,
        verifiedAt: new Date().toISOString(),
        note: 'Independent verify — no reset, no new migration; digests re-read after physical reopen',
      };
    } finally {
      await reopened.close();
    }
  } catch (e) {
    try {
      await session.close();
    } catch {
      /* ignore */
    }
    throw e;
  }
}
