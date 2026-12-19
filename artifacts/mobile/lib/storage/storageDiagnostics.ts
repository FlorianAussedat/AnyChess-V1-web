import {
  readSharedDocument,
  sharedReferences,
  isSharedBlock,
  usesSharedStorage,
} from './sharedDocuments.ts';
import type { CloudErrorKind } from '../cloud/diagnostics.ts';
export type StorageFailure = {
  stage: string;
  kind: CloudErrorKind;
  category: number | null;
  requestedBytes: number;
  operation?: string;
  nativeCode?: string | null;
};

export type InspectStorageOptions = {
  stepTimeoutMs?: number;
  onProgress?: (progress: {
    phase: string;
    done: number;
    total: number;
  }) => void;
};
import type { KeyValueStorage } from './KeyValueStorage.ts';
import { isSnapshotKey, snapshotReferences } from './snapshotStorage.ts';
import {
  SYNCABLE_STORAGE_KEYS,
  CLOUD_SESSION_KEY,
} from '../cloud/syncableKeys.ts';
import {
  buildCauseSnapshotForReport,
  type StorageCauseSnapshot,
} from './storageCauseAnalysis.ts';
import { storageCategoryMessageKey } from './storageCategories.ts';
/** UTF-8 payload estimate; excludes SQLite pages, indexes, WAL, native caches and framing overhead. */
export function approximateBytes(value: string): number {
  let n = 0;
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if (c < 128) n++;
    else if (c < 2048) n += 2;
    else if (
      c >= 0xd800 &&
      c <= 0xdbff &&
      i + 1 < value.length &&
      value.charCodeAt(i + 1) >= 0xdc00 &&
      value.charCodeAt(i + 1) <= 0xdfff
    ) {
      n += 4;
      i++;
    } else n += 3;
  }
  return n;
}
async function withTimeout<T>(
  work: Promise<T>,
  timeoutMs: number | undefined,
  label: string,
): Promise<T> {
  if (!timeoutMs || timeoutMs <= 0) return work;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`diagnostic_timeout:${label}`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Read-only sequential scan; retains root values and numeric counters, never a durable copy. The report has no keys or IDs. */
export async function inspectStorage(
  storage: KeyValueStorage,
  stable: () => boolean = () => true,
  options: InspectStorageOptions = {},
) {
  let keys: string[] = [];
  let enumerationFailed = false;
  let timedOut = false;
  try {
    keys = [...((await withTimeout(
      Promise.resolve(storage.getAllKeys?.() ?? []),
      options.stepTimeoutMs,
      'enumerate',
    )) ?? [])];
  } catch (error) {
    enumerationFailed = true;
    if (error instanceof Error && error.message.startsWith('diagnostic_timeout:')) {
      timedOut = true;
    }
  }
  const bytes = new Map<string, number>(),
    roots = new Map<string, string | null>();
  let unreadable = 0,
    skippedSensitive = 0;
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]!;
    options.onProgress?.({ phase: 'values', done: i, total: keys.length });
    if (key === CLOUD_SESSION_KEY) {
      skippedSensitive++;
      continue;
    }
    try {
      const value = await withTimeout(
        storage.getItem(key),
        options.stepTimeoutMs,
        'read',
      );
      bytes.set(key, value == null ? 0 : approximateBytes(value));
      if (usesSharedStorage(key)) roots.set(key, value);
    } catch (error) {
      unreadable++;
      if (error instanceof Error && error.message.startsWith('diagnostic_timeout:')) {
        timedOut = true;
      }
    }
  }
  const referenced = new Set<string>();
  const logical = new Map<string, number>();
  const rootReferences = new Map<string, string[]>();
  let invalidRoots = 0,
    logicalSnapshotBytes = 0;
  for (const [key, raw] of roots) {
    try {
      const parts =
        sharedReferences(raw) ?? snapshotReferences(key, raw)?.keys ?? [];
      const value = await readSharedDocument(storage, key);
      const size = value === null ? 0 : approximateBytes(value);
      logical.set(key, size);
      rootReferences.set(key, parts);
      for (const part of parts) referenced.add(part);
      if (isSnapshotKey(key)) logicalSnapshotBytes += size;
    } catch {
      invalidRoots++;
    }
  }
  let after: string[] = [];
  try {
    after = [...((await withTimeout(
      Promise.resolve(storage.getAllKeys?.() ?? []),
      options.stepTimeoutMs,
      'enumerate-after',
    )) ?? [])];
  } catch (error) {
    enumerationFailed = true;
    if (error instanceof Error && error.message.startsWith('diagnostic_timeout:')) {
      timedOut = true;
    }
  }
  const afterSet = new Set(after);
  let unchanged =
    !enumerationFailed &&
    keys.length === after.length &&
    keys.every((k) => afterSet.has(k)) &&
    stable();
  for (const [key, value] of roots) {
    try {
      if (
        (await withTimeout(
          storage.getItem(key),
          options.stepTimeoutMs,
          'stability',
        )) !== value
      ) {
        unchanged = false;
      }
    } catch (error) {
      unchanged = false;
      if (error instanceof Error && error.message.startsWith('diagnostic_timeout:')) {
        timedOut = true;
      }
    }
  }
  unchanged = unchanged && stable();
  const chunks = keys.filter((k) => /\.v1\.chunks\.[a-z0-9-]+\.\d+$/.test(k));
  const generations = (list: string[]) =>
    new Set(list.map((k) => k.slice(0, k.lastIndexOf('.')))).size;
  const candidates = chunks.filter((k) => !referenced.has(k));
  const sum = (list: string[]) =>
    list.reduce((n, k) => n + (bytes.get(k) ?? 0), 0);
  const backupRoots = keys.filter(
    (k) => isSnapshotKey(k) && k.startsWith('anychess.cloud.backup.'),
  );
  const workspaceRoots = keys.filter(
    (k) => isSnapshotKey(k) && k.startsWith('anychess.cloud.workspace.'),
  );
  const base = {
    version: 2 as const,
    readOnly: true,
    approximate: true,
    keyEnumerationAvailable:
      typeof storage.getAllKeys === 'function' && !enumerationFailed,
    cleanupAllowed: false,
    partial: enumerationFailed || unreadable > 0 || timedOut,
    timedOut,
    categories: SYNCABLE_STORAGE_KEYS.map((key, i) => ({
      category: storageCategoryMessageKey(key, i),
      bytes: logical.get(key) ?? bytes.get(key) ?? 0,
      physicalBytes: (bytes.get(key) ?? 0) + sum(rootReferences.get(key) ?? []),
      unreadable: keys.includes(key) && !bytes.has(key),
    })),
    measuredPhysicalValueBytes: sum(keys),
    lastFailure: null as StorageFailure | null,
    unreadableRows: unreadable,
    skippedSensitiveRows: skippedSensitive,
    snapshots: {
      workspaces: workspaceRoots.length,
      workspaceRootBytes: sum(workspaceRoots),
      backups: backupRoots.length,
      backupRootBytes: sum(backupRoots),
      backupPhysicalBytes: sum(
        keys.filter(
          (k) =>
            k.startsWith('anychess.cloud.backup.') && !k.endsWith('.index.v1'),
        ),
      ),
      workspacePhysicalBytes: sum(
        keys.filter((k) => k.startsWith('anychess.cloud.workspace.')),
      ),
      logicalBytes: logicalSnapshotBytes,
      invalidOrUnreadableRoots:
        invalidRoots +
        keys.filter((k) => isSnapshotKey(k) && !roots.has(k)).length,
    },
    blocks: {
      count: chunks.length,
      bytes: sum(chunks),
      sharedPoolBytes: sum(keys.filter(isSharedBlock)),
      referencedCount: referenced.size,
      referencedBytes: sum([...referenced]),
      referencedGenerations: generations([...referenced]),
      unreferencedCandidateCount: candidates.length,
      unreferencedCandidateBytes: sum(candidates),
      candidateGenerations: generations(candidates),
      referencesComplete:
        typeof storage.getAllKeys === 'function' &&
        !enumerationFailed &&
        unchanged &&
        invalidRoots === 0 &&
        unreadable === 0,
      proofOfDisposableBlocks: false,
    },
    otherCopies: {
      guestVaultBytes: bytes.get('anychess.cloud.guestPgnVault.v1') ?? 0,
      avatarRows: keys.filter((k) => k.startsWith('anychess.avatar.')).length,
      avatarBytes: sum(keys.filter((k) => k.startsWith('anychess.avatar.'))),
    },
    limits:
      'Payload estimates only; native capacity/free space cannot be determined. Logical categories are decompressed; shared physical blocks must not be added multiple times. Unreferenced blocks may be interrupted recovery copies. No cleanup is authorized.',
    cause: null as StorageCauseSnapshot | null,
  };
  return { ...base, cause: buildCauseSnapshotForReport(base, bytes) };
}

export type StorageReport = Awaited<ReturnType<typeof inspectStorage>>;
