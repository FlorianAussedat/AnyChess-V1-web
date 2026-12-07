/**
 * Non-destructive soft externalization of large PGN bodies.
 *
 * When the repertoire JSON approaches practical AsyncStorage budgets, each
 * file’s `pgnText` can live in `anychess.repertoire.body.{fileId}.v1` while the
 * index document keeps a stub. Older fully-inline documents keep loading.
 *
 * Write order (critical for crash safety):
 * 1. Write / update body shards for every file that will be stubbed.
 * 2. Only then write the stubbed index.
 * 3. After a successful index write, optionally purge orphan body keys that are
 *    not referenced by the live index (never delete a body still referenced).
 *
 * Failure modes:
 * - Body write fails mid-batch → throw; index untouched (still previous format).
 * - Index write fails after bodies → additive orphans or bodies slightly ahead of
 *   index; previous index remains readable; no referenced body is deleted.
 * - App kill mid-migration → same as above; retry is idempotent.
 */
import type { KeyValueStorage } from '../../storage/KeyValueStorage.ts';
import type { RepertoireStoreSnapshot, StoredPgnFile } from './types.ts';

/** Start externalizing when the hydrated JSON would exceed this size. */
export const REPERTOIRE_SOFT_MAX_INLINE_BYTES = 1_500_000;
/** Only re-inline after shrinking well below the max (hysteresis). */
export const REPERTOIRE_SOFT_REINLINE_BYTES = 1_000_000;
export const REPERTOIRE_BODY_KEY_PREFIX = 'anychess.repertoire.body.';

export type RepertoireBodyEnvelope = {
  version: 1;
  pgnText: string;
  updatedAt: string;
  /** Lot 10 — alternate concurrent PGN preserved for explicit resolution. */
  syncConflict?: {
    id: string;
    alternatePgnText: string;
    alternateUpdatedAt: string | null;
    unresolved: true;
    preservedAt: string;
  };
};

export type RepertoireBodyWrite = {
  fileId: string;
  pgnText: string;
  updatedAt: string;
};

export type BodyShardWriteReport = {
  attempted: number;
  written: number;
  skippedUnchanged: number;
  /** File ids successfully persisted in this call (written or unchanged). */
  durableFileIds: string[];
};

export function repertoireBodyKey(fileId: string): string {
  return `${REPERTOIRE_BODY_KEY_PREFIX}${fileId}.v1`;
}

export function isRepertoireBodyKey(key: string): boolean {
  return key.startsWith(REPERTOIRE_BODY_KEY_PREFIX) && key.endsWith('.v1');
}

export function fileIdFromRepertoireBodyKey(key: string): string | null {
  if (!isRepertoireBodyKey(key)) return null;
  const mid = key.slice(REPERTOIRE_BODY_KEY_PREFIX.length, -'.v1'.length);
  return mid.length > 0 ? mid : null;
}

const BODY_STUB = '';

export function approxRepertoireJsonBytes(snapshot: RepertoireStoreSnapshot): number {
  try {
    return JSON.stringify(snapshot).length;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

/**
 * Decide whether the next index write should stub PGN bodies.
 * `indexAlreadyExternalized` comes from the last durable index on disk.
 */
export function shouldExternalizeRepertoireBodies(
  snapshot: RepertoireStoreSnapshot,
  indexAlreadyExternalized = false,
): boolean {
  const bytes = approxRepertoireJsonBytes(snapshot);
  if (indexAlreadyExternalized) {
    return bytes >= REPERTOIRE_SOFT_REINLINE_BYTES;
  }
  return bytes >= REPERTOIRE_SOFT_MAX_INLINE_BYTES;
}

/** True when the on-disk index already stores empty stubs for at least one file. */
export function indexSnapshotLooksExternalized(
  snapshot: RepertoireStoreSnapshot,
): boolean {
  return snapshot.files.some((file) => !(file.pgnText && file.pgnText.length > 0));
}

/** Prepare a snapshot for disk: optionally strip large pgn texts to stubs. */
export function projectRepertoireForStorage(
  snapshot: RepertoireStoreSnapshot,
  externalize: boolean,
): {
  index: RepertoireStoreSnapshot;
  bodies: RepertoireBodyWrite[];
} {
  if (!externalize) {
    return { index: snapshot, bodies: [] };
  }
  const bodies: RepertoireBodyWrite[] = [];
  const files: StoredPgnFile[] = snapshot.files.map((file) => {
    const text = file.pgnText ?? '';
    if (!text) return file;
    bodies.push({
      fileId: file.id,
      pgnText: text,
      updatedAt: file.updatedAt || file.importedAt || new Date().toISOString(),
    });
    return { ...file, pgnText: BODY_STUB };
  });
  return {
    index: { ...snapshot, files },
    bodies,
  };
}

export function readBodyPayload(raw: string | null): string | null {
  if (raw == null || raw.length === 0) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<RepertoireBodyEnvelope>;
    if (parsed && typeof parsed.pgnText === 'string') return parsed.pgnText;
  } catch {
    /* legacy plain-text body */
  }
  return raw;
}

export type HydrateBodiesResult = {
  snapshot: RepertoireStoreSnapshot;
  /** Stubbed files whose body key was missing (should not happen after healthy writes). */
  missingBodyFileIds: string[];
};

/** Hydrate stubs from external body keys (missing keys leave empty text). */
export async function hydrateRepertoireBodies(
  storage: KeyValueStorage,
  snapshot: RepertoireStoreSnapshot,
): Promise<RepertoireStoreSnapshot> {
  return (await hydrateRepertoireBodiesDetailed(storage, snapshot)).snapshot;
}

export async function hydrateRepertoireBodiesDetailed(
  storage: KeyValueStorage,
  snapshot: RepertoireStoreSnapshot,
): Promise<HydrateBodiesResult> {
  const files: StoredPgnFile[] = [];
  const missingBodyFileIds: string[] = [];
  for (const file of snapshot.files) {
    if (file.pgnText && file.pgnText.length > 0) {
      files.push(file);
      continue;
    }
    try {
      const raw = await storage.getItem(repertoireBodyKey(file.id));
      const text = readBodyPayload(raw);
      if (text != null && text.length > 0) {
        files.push({ ...file, pgnText: text });
        continue;
      }
      missingBodyFileIds.push(file.id);
    } catch {
      missingBodyFileIds.push(file.id);
    }
    files.push(file);
  }
  return { snapshot: { ...snapshot, files }, missingBodyFileIds };
}

/**
 * Persist body envelopes. Skips writes when the durable payload is unchanged.
 * Throws on the first hard failure after reporting how far it got via the error
 * cause is not structured — callers should not stub the index if this rejects.
 */
export async function writeRepertoireBodyShards(
  storage: KeyValueStorage,
  bodies: readonly RepertoireBodyWrite[],
): Promise<BodyShardWriteReport> {
  const report: BodyShardWriteReport = {
    attempted: bodies.length,
    written: 0,
    skippedUnchanged: 0,
    durableFileIds: [],
  };
  for (const body of bodies) {
    const key = repertoireBodyKey(body.fileId);
    let existing: string | null = null;
    let existingConflict: RepertoireBodyEnvelope['syncConflict'];
    try {
      existing = await storage.getItem(key);
      if (existing) {
        try {
          const parsed = JSON.parse(existing) as Partial<RepertoireBodyEnvelope>;
          if (parsed.syncConflict?.unresolved === true) {
            existingConflict = parsed.syncConflict;
          }
        } catch {
          /* ignore */
        }
      }
    } catch {
      existing = null;
    }
    const envelope: RepertoireBodyEnvelope = {
      version: 1,
      pgnText: body.pgnText,
      updatedAt: body.updatedAt,
      ...(existingConflict ? { syncConflict: existingConflict } : {}),
    };
    const encoded = JSON.stringify(envelope);
    if (existing != null && readBodyPayload(existing) === body.pgnText) {
      report.skippedUnchanged += 1;
      report.durableFileIds.push(body.fileId);
      continue;
    }
    if (storage.updateItem) {
      await storage.updateItem(key, () => encoded);
    } else {
      await storage.setItem(key, encoded);
    }
    report.written += 1;
    report.durableFileIds.push(body.fileId);
  }
  return report;
}

export async function listRepertoireBodyKeys(
  storage: KeyValueStorage,
): Promise<string[]> {
  if (!storage.getAllKeys) return [];
  try {
    const keys = await storage.getAllKeys();
    return keys.filter(isRepertoireBodyKey);
  } catch {
    return [];
  }
}

/** Body keys whose fileId is not present in the given index snapshot. */
export function orphanRepertoireBodyKeys(
  bodyKeys: readonly string[],
  index: RepertoireStoreSnapshot,
): string[] {
  const live = new Set(index.files.map((f) => f.id));
  return bodyKeys.filter((key) => {
    const id = fileIdFromRepertoireBodyKey(key);
    return !id || !live.has(id);
  });
}

/**
 * Safe cleanup: remove body shards not referenced by the durable index.
 * Never deletes a body for a file id still listed in `index`, even if empty.
 */
export async function purgeOrphanRepertoireBodyShards(
  storage: KeyValueStorage,
  index: RepertoireStoreSnapshot,
): Promise<{ removed: string[] }> {
  const keys = await listRepertoireBodyKeys(storage);
  const orphans = orphanRepertoireBodyKeys(keys, index);
  const removed: string[] = [];
  for (const key of orphans) {
    try {
      await storage.removeItem(key);
      removed.push(key);
    } catch {
      /* keep trying others; orphan left for a later pass */
    }
  }
  return { removed };
}
