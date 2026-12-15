/**
 * Lot 02C pass 5 — common storage coordination across engines.
 *
 * Does NOT claim a single atomic transaction across SQLite files / AsyncStorage.
 * It serializes exclusive product operations in-process, records a durable
 * barrier intent when a library DB is available, and classifies recovery
 * diagnostics for boot. Distributed activation stays off.
 */
import type { OpeningsSqlDatabase as Db } from '../openingsSqlite/OpeningsSqliteDatabase.ts';
import {
  cloudOperationCoordinator,
  type CloudOperationKind,
  type CloudOperationLock,
} from '../cloud/operationCoordinator.ts';
import type { KeyValueStorage } from './KeyValueStorage.ts';

export type StorageExclusiveKind =
  | CloudOperationKind
  | 'library-migration'
  | 'library-restore'
  | 'workspace-restore'
  | 'library-mutation'
  | 'score-restore'
  | 'preferences-batch'
  | 'shared-documents-batch';

export type StorageBarrierReason =
  | 'recoverable'
  | 'archive_absent'
  | 'safety_absent'
  | 'archive_corrupt'
  | 'data_conflict'
  | 'owner_mismatch'
  | 'disk_full'
  | 'async_quota'
  | 'sqlite_locked'
  | 'sqlite_unavailable'
  | 'publication_uncertain'
  | 'interrupted'
  | 'busy'
  | 'none';

export type StorageBarrierDiagnosis = {
  reason: StorageBarrierReason;
  reasonFr: string;
  reasonEn: string;
  /** True when an explicit resume path exists (never implies auto-reset). */
  recoverable: boolean;
  /** Durable keys observed (may be empty when only process-local). */
  evidence: string[];
  detail?: string;
};

const REASON_COPY: Record<
  StorageBarrierReason,
  { fr: string; en: string; recoverable: boolean }
> = {
  none: {
    fr: 'Aucune opération de stockage exclusive en cours',
    en: 'No exclusive storage operation in progress',
    recoverable: false,
  },
  recoverable: {
    fr: 'Opération récupérable — reprise explicite requise',
    en: 'Recoverable operation — explicit resume required',
    recoverable: true,
  },
  archive_absent: {
    fr: 'Archive absente',
    en: 'Archive missing',
    recoverable: false,
  },
  safety_absent: {
    fr: 'Sauvegarde de sécurité absente',
    en: 'Safety backup missing',
    recoverable: false,
  },
  archive_corrupt: {
    fr: 'Archive corrompue',
    en: 'Archive corrupt',
    recoverable: false,
  },
  data_conflict: {
    fr: 'Conflit de données',
    en: 'Data conflict',
    recoverable: false,
  },
  owner_mismatch: {
    fr: 'Propriétaire différent',
    en: 'Different owner',
    recoverable: false,
  },
  disk_full: {
    fr: 'Espace disque insuffisant',
    en: 'Insufficient disk space',
    recoverable: false,
  },
  async_quota: {
    fr: 'AsyncStorage saturé',
    en: 'AsyncStorage quota exceeded',
    recoverable: false,
  },
  sqlite_locked: {
    fr: 'SQLite inaccessible ou verrouillé',
    en: 'SQLite locked or unavailable',
    recoverable: false,
  },
  sqlite_unavailable: {
    fr: 'Stockage SQLite inaccessible',
    en: 'SQLite storage unavailable',
    recoverable: false,
  },
  publication_uncertain: {
    fr: 'État de publication incertain',
    en: 'Publication state uncertain',
    recoverable: true,
  },
  interrupted: {
    fr: 'Opération interrompue — ne pas réinitialiser',
    en: 'Interrupted operation — do not reset',
    recoverable: true,
  },
  busy: {
    fr: 'Une autre opération exclusive est en cours',
    en: 'Another exclusive operation is in progress',
    recoverable: false,
  },
};

const CLOUD_KINDS = new Set<string>([
  'personal-restore',
  'boot-recovery',
  'account-switch',
  'sign-in',
  'sign-out',
  'sync',
  'cloud-backup-restore',
  'cloud-backup-create',
]);

type LocalHold = {
  token: string;
  kind: StorageExclusiveKind;
  ownerId: string | null;
  startedAtIso: string;
  detail?: string;
};

let localHold: LocalHold | null = null;
let tokenSeq = 0;
const waiters: Array<() => void> = [];

function nextToken(): string {
  tokenSeq += 1;
  return `sc-${Date.now().toString(36)}-${tokenSeq.toString(36)}`;
}

function wake(): void {
  while (waiters.length) waiters.shift()?.();
}

function diagnosis(
  reason: StorageBarrierReason,
  evidence: string[] = [],
  detail?: string,
): StorageBarrierDiagnosis {
  const copy = REASON_COPY[reason];
  return {
    reason,
    reasonFr: copy.fr,
    reasonEn: copy.en,
    recoverable: copy.recoverable,
    evidence,
    detail,
  };
}

export function storageBarrierCopy(
  reason: StorageBarrierReason,
  language: 'fr' | 'en',
): string {
  return language === 'fr' ? REASON_COPY[reason].fr : REASON_COPY[reason].en;
}

/** Map known failure codes to a durable diagnosis (never suggests reset). */
export function classifyStorageFailure(error: unknown): StorageBarrierDiagnosis {
  const message = error instanceof Error ? error.message : String(error);
  if (/consumer_suspended|cloud_op_blocked:busy|storage_busy/i.test(message))
    return diagnosis('busy', [], message);
  if (/owner_changed|owner-mismatch|live-owner/i.test(message))
    return diagnosis('owner_mismatch', [], message);
  if (/backup_invalid|corrupt|digest_mismatch|journal_conflict/i.test(message))
    return diagnosis('archive_corrupt', [], message);
  if (/backup_library_missing|archive.*absent|absent/i.test(message))
    return diagnosis('archive_absent', [], message);
  if (/safety|copie de sécurité/i.test(message))
    return diagnosis('safety_absent', [], message);
  if (/ENOSPC|no space|disk_full|SQLITE_FULL/i.test(message))
    return diagnosis('disk_full', [], message);
  if (/quota/i.test(message)) return diagnosis('async_quota', [], message);
  if (/SQLITE_BUSY|SQLITE_LOCKED|database is locked/i.test(message))
    return diagnosis('sqlite_locked', [], message);
  if (/SQLITE_CANTOPEN|EACCES|unavailable/i.test(message))
    return diagnosis('sqlite_unavailable', [], message);
  if (/publication|validated_generation|preparing_generation/i.test(message))
    return diagnosis('publication_uncertain', [], message);
  if (/modified_during|conflict|stale_library/i.test(message))
    return diagnosis('data_conflict', [], message);
  if (/interrupted|restore_intent|restore_lock|migration_lock/i.test(message))
    return diagnosis('interrupted', [], message);
  return diagnosis('interrupted', [], message);
}

/**
 * Inspect durable library meta for an interrupted exclusive operation.
 * Read-only — never resumes, never clears, never resets.
 */
export async function inspectDurableStorageBarrier(
  db: Db,
  owner: string,
): Promise<StorageBarrierDiagnosis> {
  try {
    const hasMeta = await db.getFirst<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='game_library_meta'",
    );
    if (!hasMeta) {
      if (localHold) return diagnosis('busy', ['process_local'], localHold.kind);
      const cloud = cloudOperationCoordinator.getLock();
      if (cloud) return diagnosis('busy', ['cloud_op'], cloud.kind);
      return diagnosis('none');
    }
    const rows = await db.getAll<{ key: string; value: string }>(
      `SELECT key, value FROM game_library_meta
       WHERE workspace_id=? AND generation=0
         AND key IN (
           'migration_lock','restore_lock','restore_intent','storage_barrier',
           'preparing_generation','validated_generation','publication_proof',
           'active_backend'
         )`,
      [owner],
    );
    const map = new Map(rows.map((r) => [r.key, r.value]));
    const evidence = [...map.keys()];
    // Incomplete multi-doc restore always wins — never treat as a normal published space.
    // Cleared markers keep the key with an empty value (resume sets restore_intent='').
    // An empty value is not a live barrier — otherwise lastVerify stays sticky forever.
    const liveMarker = (key: string) => {
      const value = map.get(key);
      return value != null && value !== '';
    };
    if (liveMarker('restore_intent') || liveMarker('restore_lock')) {
      return diagnosis('recoverable', evidence, 'workspace_restore');
    }
    // migration_lock alone may identify the published operation. Only an open
    // prepare / non-published journal is an interrupted migration.
    if (map.get('preparing_generation')) {
      return diagnosis('recoverable', evidence, 'library_migration');
    }
    if (map.has('migration_lock')) {
      const op = await db.getFirst<{ state: string }>(
        `SELECT state FROM migration_operations WHERE owner_id=? AND operation_id=?`,
        [owner, map.get('migration_lock')!],
      );
      if (op && op.state !== 'published') {
        return diagnosis('recoverable', evidence, 'library_migration');
      }
    }
    if (map.get('active_backend') === 'sqlite_v1' && !map.has('publication_proof')) {
      return diagnosis('publication_uncertain', evidence);
    }
    if (map.has('storage_barrier')) {
      return diagnosis('interrupted', evidence, map.get('storage_barrier'));
    }
    if (localHold) {
      return diagnosis('busy', ['process_local'], localHold.kind);
    }
    const cloud = cloudOperationCoordinator.getLock();
    if (cloud) {
      return diagnosis('busy', ['cloud_op'], cloud.kind);
    }
    return diagnosis('none', evidence);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // Pre-library installs have no game_library_meta — not an interrupted barrier.
    if (/no such table|game_library_meta/i.test(message)) return diagnosis('none');
    return classifyStorageFailure(error);
  }
}

async function putBarrier(db: Db | null | undefined, owner: string, kind: StorageExclusiveKind) {
  if (!db) return;
  try {
    await db.run(
      `INSERT INTO game_library_meta(workspace_id,generation,key,value)
       VALUES(?,?,?,?)
       ON CONFLICT(workspace_id,generation,key) DO UPDATE SET value=excluded.value`,
      [owner, 0, 'storage_barrier', kind],
    );
  } catch {
    // Barrier is best-effort when schema/tables are absent (pre-library installs).
  }
}

async function clearBarrier(db: Db | null | undefined, owner: string) {
  if (!db) return;
  try {
    await db.run(
      `DELETE FROM game_library_meta WHERE workspace_id=? AND generation=0 AND key='storage_barrier'`,
      [owner],
    );
  } catch {
    /* ignore */
  }
}

function isCloudKind(kind: StorageExclusiveKind): kind is CloudOperationKind {
  return CLOUD_KINDS.has(kind);
}

/**
 * Run exclusive storage work. Cloud kinds reuse CloudOperationCoordinator.
 * Library/score/preferences kinds use a process-local hold that cooperates
 * with legacyDocuments / reserveLibrary (callers still use those APIs).
 */
export async function runStorageExclusive<T>(
  kind: StorageExclusiveKind,
  ownerId: string | null,
  fn: (assertOwner: () => Promise<void> | void) => Promise<T>,
  opts?: {
    detail?: string;
    liveStorage?: KeyValueStorage;
    /** Optional openings/library DB for durable barrier intent. */
    db?: Db | null;
    queue?: boolean;
  },
): Promise<T> {
  if (isCloudKind(kind)) {
    return cloudOperationCoordinator.runExclusive(kind, ownerId, (assertOwner) => fn(assertOwner), {
      detail: opts?.detail,
      liveStorage: opts?.liveStorage,
      queue: opts?.queue,
    });
  }

  if (localHold) {
    throw Object.assign(new Error(`storage_busy:${localHold.kind}`), {
      diagnosis: diagnosis('busy', ['process_local'], localHold.kind),
    });
  }
  const cloud = cloudOperationCoordinator.getLock();
  if (cloud) {
    throw Object.assign(new Error(`storage_busy:${cloud.kind}`), {
      diagnosis: diagnosis('busy', ['cloud_op'], cloud.kind),
    });
  }

  const hold: LocalHold = {
    token: nextToken(),
    kind,
    ownerId,
    startedAtIso: new Date().toISOString(),
    detail: opts?.detail,
  };
  localHold = hold;
  if (ownerId) await putBarrier(opts?.db, ownerId, kind);
  try {
    const assertOwner = async () => {
      if (!localHold || localHold.token !== hold.token) {
        throw new Error(`storage_token_lost:${hold.token}`);
      }
      if (ownerId == null || !opts?.liveStorage) return;
      const { CLOUD_ACTIVE_USER_KEY, GUEST_OWNER_ID } = await import(
        '../cloud/syncableKeys.ts'
      );
      const live =
        (await opts.liveStorage.getItem(CLOUD_ACTIVE_USER_KEY)) ?? GUEST_OWNER_ID;
      if (live !== ownerId) {
        throw new Error(`storage_live_owner_changed:${ownerId}->${live}`);
      }
    };
    return await fn(assertOwner);
  } finally {
    if (localHold?.token === hold.token) localHold = null;
    if (ownerId) await clearBarrier(opts?.db, ownerId);
    wake();
  }
}

export function getStorageExclusiveHold(): LocalHold | null {
  return localHold;
}

export function getCombinedBusyLock():
  | LocalHold
  | CloudOperationLock
  | null {
  return localHold ?? cloudOperationCoordinator.getLock();
}

/** Test helper — clears process-local hold only. */
export function __resetStorageCoordinationForTests(): void {
  localHold = null;
  wake();
}
