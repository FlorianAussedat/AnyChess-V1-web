/**
 * Read-only storage diagnostic independent of sync, account UI and workspace
 * admission. Produces a partial report when a source is unavailable. Never
 * migrates, repairs, initializes destructively, or writes diagnostic state.
 */
import type { KeyValueStorage } from './KeyValueStorage.ts';
import {
  inspectStorage,
  type InspectStorageOptions,
  type StorageFailure,
  type StorageReport,
} from './storageDiagnostics.ts';
import { PREVIEW_ASYNC_STORAGE_CEILING_BYTES } from './storageCauseAnalysis.ts';
import {
  inspectPersonalBackupArtifacts,
} from '../personalBackup/artifactStore.ts';
import {
  resolveBackupArtifactFs,
  type BackupArtifactFs,
} from '../personalBackup/artifactFs.ts';
import {
  CLOUD_ACTIVE_USER_KEY,
  GUEST_OWNER_ID,
} from '../cloud/syncableKeys.ts';

export type PhysicalStorageProbe = {
  asyncStorage?: () => Promise<{
    status: 'measured' | 'unavailable';
    pageSize?: number;
    pageCount?: number;
    freelistCount?: number;
    maxPageCount?: number;
    fileBytes?: number;
    walBytes?: number;
    shmBytes?: number;
    journalMode?: string;
    quickCheck?: string;
    effectiveQuotaBytes?: number | null;
  }>;
  openingsDb?: () => Promise<{
    status: 'measured' | 'unavailable';
    fileBytes?: number;
    walBytes?: number;
  }>;
};

export type AutonomousDiagnosticReport = {
  version: 1;
  readOnly: true;
  cleanupAllowed: false;
  status: 'complete' | 'partial' | 'unavailable';
  durationMs: number;
  steps: Array<{ phase: string; status: 'ok' | 'partial' | 'unavailable' | 'timeout'; durationMs: number }>;
  storage: StorageReport | null;
  families: Array<{ family: string; count: number; bytes: number }>;
  physical: {
    configuredQuotaBytes: number;
    asyncStorage: Awaited<ReturnType<NonNullable<PhysicalStorageProbe['asyncStorage']>>>;
    openingsDb: Awaited<ReturnType<NonNullable<PhysicalStorageProbe['openingsDb']>>>;
  };
  backupArtifact: {
    present: boolean;
    verified: boolean;
    byteSize: number | null;
    source: string | null;
    fileCount: number;
    verifiedFileCount: number;
  };
  writes: 0;
};

const DEFAULT_TIMEOUT_MS = 4000;

function familyOf(key: string): string {
  if (key.startsWith('anychess.storage.pool.v1.chunks.')) return 'sharedBlocks';
  if (key.startsWith('anychess.cloud.backup.')) return 'internalBackups';
  if (key.startsWith('anychess.cloud.workspace.')) return 'workspaces';
  if (key.includes('.chunks.')) return 'legacyChunks';
  if (key.startsWith('anychess.personalBackup.')) return 'backupMetadata';
  if (key.startsWith('anychess.avatar.')) return 'avatars';
  return 'other';
}

async function bounded<T>(
  work: () => Promise<T>,
  timeoutMs: number,
): Promise<{ ok: true; value: T } | { ok: false; timeout: boolean }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const value = await Promise.race([
      work(),
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error('diagnostic_timeout')), timeoutMs);
      }),
    ]);
    return { ok: true, value };
  } catch (error) {
    return {
      ok: false,
      timeout: error instanceof Error && error.message === 'diagnostic_timeout',
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function runAutonomousStorageDiagnostic(input: {
  storage: KeyValueStorage;
  fs?: BackupArtifactFs | null;
  probe?: PhysicalStorageProbe;
  timeoutMs?: number;
  onProgress?: InspectStorageOptions['onProgress'];
}): Promise<AutonomousDiagnosticReport> {
  const started = Date.now();
  const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const steps: AutonomousDiagnosticReport['steps'] = [];
  const mark = (
    phase: string,
    status: AutonomousDiagnosticReport['steps'][number]['status'],
    at: number,
  ) => {
    steps.push({ phase, status, durationMs: Date.now() - at });
  };

  let storageReport: StorageReport | null = null;
  const inspectStarted = Date.now();
  try {
    storageReport = await inspectStorage(input.storage, () => true, {
      stepTimeoutMs: timeoutMs,
      onProgress: input.onProgress,
    });
    const failureSource = input.storage as KeyValueStorage & {
      lastStorageFailure?: () => StorageFailure | null;
    };
    if (failureSource.lastStorageFailure) {
      storageReport = {
        ...storageReport,
        lastFailure: failureSource.lastStorageFailure() ?? storageReport.lastFailure,
      };
    }
    mark(
      'asyncStorage',
      storageReport.partial ? 'partial' : 'ok',
      inspectStarted,
    );
  } catch {
    mark('asyncStorage', 'unavailable', inspectStarted);
  }

  const familiesStarted = Date.now();
  const familiesMap = new Map<string, { count: number; bytes: number }>();
  const keysResult = await bounded(
    async () => [...((await input.storage.getAllKeys?.()) ?? [])],
    timeoutMs,
  );
  if (keysResult.ok) {
    for (const key of keysResult.value) {
      const family = familyOf(key);
      const row = familiesMap.get(family) ?? { count: 0, bytes: 0 };
      row.count += 1;
      try {
        const value = await input.storage.getItem(key);
        row.bytes += value ? value.length : 0;
      } catch {
        /* keep family count even if one value is unreadable */
      }
      familiesMap.set(family, row);
    }
    mark('families', 'ok', familiesStarted);
  } else {
    mark('families', keysResult.timeout ? 'timeout' : 'unavailable', familiesStarted);
  }

  const physicalStarted = Date.now();
  const asyncStorage = input.probe?.asyncStorage
    ? await input.probe.asyncStorage().catch(() => ({ status: 'unavailable' as const }))
    : { status: 'unavailable' as const };
  const openingsDb = input.probe?.openingsDb
    ? await input.probe.openingsDb().catch(() => ({ status: 'unavailable' as const }))
    : { status: 'unavailable' as const };
  mark(
    'physical',
    asyncStorage.status === 'measured' || openingsDb.status === 'measured'
      ? 'ok'
      : 'unavailable',
    physicalStarted,
  );

  const artifactStarted = Date.now();
  let ownerId: string | null = null;
  try {
    ownerId = (await input.storage.getItem(CLOUD_ACTIVE_USER_KEY)) ?? GUEST_OWNER_ID;
  } catch {
    ownerId = null;
  }
  const fs = input.fs === undefined ? resolveBackupArtifactFs() : input.fs;
  const backupArtifact = await inspectPersonalBackupArtifacts(ownerId, fs).catch(
    () => ({
      present: false,
      verified: false,
      byteSize: null,
      source: null,
      fileCount: 0,
      verifiedFileCount: 0,
    }),
  );
  mark(
    'backupArtifact',
    ownerId ? 'ok' : 'partial',
    artifactStarted,
  );

  const unavailable = steps.every((step) => step.status === 'unavailable' || step.status === 'timeout');
  const partial = steps.some((step) => step.status !== 'ok');
  return {
    version: 1,
    readOnly: true,
    cleanupAllowed: false,
    status: unavailable ? 'unavailable' : partial ? 'partial' : 'complete',
    durationMs: Date.now() - started,
    steps,
    storage: storageReport,
    families: [...familiesMap.entries()].map(([family, row]) => ({
      family,
      count: row.count,
      bytes: row.bytes,
    })),
    physical: {
      configuredQuotaBytes: PREVIEW_ASYNC_STORAGE_CEILING_BYTES,
      asyncStorage,
      openingsDb,
    },
    backupArtifact,
    writes: 0,
  };
}

export function autonomousDiagnosticText(
  report: AutonomousDiagnosticReport,
  storageText: string,
): string {
  const lines = [
    `status:${report.status}`,
    `durationMs:${report.durationMs}`,
    `configuredQuotaBytes:${report.physical.configuredQuotaBytes}`,
    `asyncStorage:${report.physical.asyncStorage.status}`,
    `openingsDb:${report.physical.openingsDb.status}`,
    `backupArtifact:${report.backupArtifact.present ? 'present' : 'absent'}`,
    `backupVerified:${report.backupArtifact.verified}`,
    `backupFiles:${report.backupArtifact.fileCount}`,
    `backupVerifiedFiles:${report.backupArtifact.verifiedFileCount}`,
    `writes:${report.writes}`,
    ...report.steps.map(
      (step) => `step:${step.phase}:${step.status}:${step.durationMs}`,
    ),
    ...report.families.map(
      (row) => `family:${row.family}:${row.count}:${row.bytes}`,
    ),
    '',
    storageText,
  ];
  if (report.physical.asyncStorage.status === 'measured') {
    const p = report.physical.asyncStorage;
    lines.splice(
      4,
      0,
      `pages:${p.pageCount ?? 'unavailable'}`,
      `freelist:${p.freelistCount ?? 'unavailable'}`,
      `fileBytes:${p.fileBytes ?? 'unavailable'}`,
    );
  }
  return lines.join('\n');
}
