/**
 * Read-only cause hypotheses for local storage refusals.
 * Aggregates counts/bytes only — never keys, PGN, owner ids, or payloads.
 */
import type { CloudErrorKind } from '../cloud/diagnostics.ts';

/** Documented Preview/Dev AsyncStorage SQLite ceiling (BuildConfig). Not measured free space. */
export const PREVIEW_ASYNC_STORAGE_CEILING_BYTES = 32 * 1024 * 1024;

export type StorageCauseHypothesis =
  | 'no_recent_failure'
  | 'async_storage_db_near_full'
  | 'per_row_too_large'
  | 'backup_amplification'
  | 'soft_shard_migration_peak'
  | 'unclassified_local_storage';

export type StorageFamilyBytes = {
  count: number;
  bytes: number;
};

export type StorageCauseFailureRef = {
  stage: string;
  kind: CloudErrorKind;
  category: number | null;
  requestedBytes: number;
};

export type StorageCauseSnapshot = {
  repertoireBodyShards: StorageFamilyBytes;
  statsBatchShards: StorageFamilyBytes;
  measuredPhysicalValueBytes: number;
  backupPhysicalBytes: number;
  unreferencedCandidateBytes: number;
  /** Approximate fill vs documented Preview ceiling; null if ceiling unknown. */
  fillRatioApprox: number | null;
  lastFailure: StorageCauseFailureRef | null;
  hypothesis: StorageCauseHypothesis;
  /** Short machine token for tests / support — not user PII. */
  hypothesisCode: string;
};

export function isRepertoireBodyStorageKey(key: string): boolean {
  return key.startsWith('anychess.repertoire.body.') && key.endsWith('.v1');
}

export function isOpeningStatsBatchStorageKey(key: string): boolean {
  return /^anychess\.openingStats\.batch\./i.test(key);
}

export function familyBytesFromKeyMap(
  bytesByKey: ReadonlyMap<string, number>,
  predicate: (key: string) => boolean,
): StorageFamilyBytes {
  let count = 0;
  let bytes = 0;
  for (const [key, value] of bytesByKey) {
    if (!predicate(key)) continue;
    count += 1;
    bytes += value;
  }
  return { count, bytes };
}

export function classifyStorageCause(input: {
  measuredPhysicalValueBytes: number;
  backupPhysicalBytes: number;
  unreferencedCandidateBytes: number;
  repertoireBodyShards: StorageFamilyBytes;
  statsBatchShards: StorageFamilyBytes;
  lastFailure: StorageCauseFailureRef | null;
  ceilingBytes?: number;
}): StorageCauseSnapshot {
  const ceiling = input.ceilingBytes ?? PREVIEW_ASYNC_STORAGE_CEILING_BYTES;
  const fillRatioApprox =
    ceiling > 0 ? input.measuredPhysicalValueBytes / ceiling : null;
  const kind: CloudErrorKind | null = input.lastFailure?.kind ?? null;
  const stage = input.lastFailure?.stage ?? '';

  let hypothesis: StorageCauseHypothesis = 'no_recent_failure';
  if (kind === 'local_size_limit') {
    hypothesis = 'per_row_too_large';
  } else if (kind === 'local_quota' || kind === 'local_storage') {
    // Prefer specific stage tokens over the generic shared-pool write stage.
    if (/repertoire\.body|body_shard|soft.?shard/i.test(stage)) {
      hypothesis = 'soft_shard_migration_peak';
    } else if (
      /backup|snapshot/i.test(stage) &&
      input.backupPhysicalBytes >
        Math.max(512 * 1024, input.measuredPhysicalValueBytes * 0.35)
    ) {
      hypothesis = 'backup_amplification';
    } else if (fillRatioApprox != null && fillRatioApprox >= 0.7) {
      hypothesis = 'async_storage_db_near_full';
    } else if (kind === 'local_quota') {
      // SQLITE_FULL with unknown fill still maps to global DB ceiling pressure.
      hypothesis = 'async_storage_db_near_full';
    } else {
      hypothesis = 'unclassified_local_storage';
    }
  }

  return {
    repertoireBodyShards: input.repertoireBodyShards,
    statsBatchShards: input.statsBatchShards,
    measuredPhysicalValueBytes: input.measuredPhysicalValueBytes,
    backupPhysicalBytes: input.backupPhysicalBytes,
    unreferencedCandidateBytes: input.unreferencedCandidateBytes,
    fillRatioApprox,
    lastFailure: input.lastFailure,
    hypothesis,
    hypothesisCode: hypothesis,
  };
}

export function buildCauseSnapshotForReport(
  report: {
    measuredPhysicalValueBytes: number;
    snapshots: { backupPhysicalBytes: number };
    blocks: { unreferencedCandidateBytes: number };
    lastFailure: StorageCauseFailureRef | null;
  },
  bytesByKey: ReadonlyMap<string, number>,
): StorageCauseSnapshot {
  return classifyStorageCause({
    measuredPhysicalValueBytes: report.measuredPhysicalValueBytes,
    backupPhysicalBytes: report.snapshots.backupPhysicalBytes,
    unreferencedCandidateBytes: report.blocks.unreferencedCandidateBytes,
    repertoireBodyShards: familyBytesFromKeyMap(
      bytesByKey,
      isRepertoireBodyStorageKey,
    ),
    statsBatchShards: familyBytesFromKeyMap(
      bytesByKey,
      isOpeningStatsBatchStorageKey,
    ),
    lastFailure: report.lastFailure,
  });
}
