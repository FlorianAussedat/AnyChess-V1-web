import { sha256Hex } from '../personalBackup/integrity.ts';
/**
 * Lot 10 — private historical cloud backups, independent from live sync docs.
 * Uses the Lot 09 .anychess wire format. Never writes into user_documents.
 */
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { defaultKeyValueStorage } from '../storage/AsyncKeyValueStorage.ts';
import { createPersonalBackup } from '../personalBackup/createBackup.ts';
import { restorePersonalBackup } from '../personalBackup/restoreBackup.ts';
import { docsIntegrityDigest } from '../personalBackup/integrity.ts';
import type { BackupInventory, RestoreReport } from '../personalBackup/types.ts';
import type {
  CloudPrivateBackupMeta,
  CloudPrivateBackupRecord,
  CloudRemote,
} from './types.ts';
import { cloudOperationCoordinator } from './operationCoordinator.ts';
import { getActiveCloudEngine } from './cloudStore.ts';
import { CLOUD_ACTIVE_USER_KEY, GUEST_OWNER_ID } from './syncableKeys.ts';
import { CloudOperationError } from './diagnostics.ts';
import { decideCloudTransfer } from './syncTransport.ts';

/** Soft retention: keep recent dailies + weeklies without paid tiers. */
export const PRIVATE_CLOUD_BACKUP_RETENTION = {
  keepDaily: 7,
  keepWeekly: 4,
  maxSnapshots: 14,
} as const;

/** Local marker: last successful automatic cloud backup day (YYYY-MM-DD). */
export const PRIVATE_CLOUD_AUTO_BACKUP_DAY_KEY =
  'anychess.cloud.privateAutoBackupDay.v1';

export type PrivateCloudAvailability =
  | 'available'
  | 'empty'
  | 'migration-pending'
  | 'network'
  | 'quota'
  | 'access-denied'
  | 'remote-unsupported'
  | 'not-signed-in';

export type PrivateCloudBackupListResult =
  | {
      ok: true;
      backups: CloudPrivateBackupMeta[];
      remoteAvailable: boolean;
      availability: Exclude<
        PrivateCloudAvailability,
        'network' | 'quota' | 'access-denied' | 'migration-pending' | 'not-signed-in' | 'remote-unsupported'
      >;
    }
  | {
      ok: false;
      reason:
        | 'not-signed-in'
        | 'remote-unsupported'
        | 'migration-pending'
        | 'network'
        | 'quota'
        | 'access-denied'
        | 'error';
      availability: PrivateCloudAvailability;
      detail?: string;
    };

export type CreatePrivateCloudBackupResult =
  | { ok: true; meta: CloudPrivateBackupMeta; deduped: boolean }
  | {
      ok: false;
      reason:
        | 'not-signed-in'
        | 'remote-unsupported'
        | 'quota'
        | 'too-large'
        | 'error'
        | 'busy'
        | 'owner-mismatch'
        | 'deferred'
        | 'unchanged'
        | 'exercise-active';
      detail?: string;
    };

async function assertLiveOwner(
  storage: KeyValueStorage,
  userId: string,
): Promise<true | { ok: false; reason: 'owner-mismatch'; detail: string }> {
  const live = (await storage.getItem(CLOUD_ACTIVE_USER_KEY)) ?? GUEST_OWNER_ID;
  if (live !== userId) {
    return { ok: false, reason: 'owner-mismatch', detail: `${live}->${userId}` };
  }
  return true;
}

function inventoryFromBackup(inv: BackupInventory): CloudPrivateBackupMeta['inventory'] {
  return {
    folderCount: inv.folderCount,
    fileCount: inv.fileCount,
    lineCount: inv.lineCount,
    sheetCount: inv.sheetCount,
    attemptCount: inv.attemptCount,
    gameCount: inv.gameCount,
    preferencesIncluded: inv.preferencesIncluded,
    docKeyCount: inv.docKeyCount,
    ...(inv.scoreEventCount !== undefined ? { scoreEventCount: inv.scoreEventCount } : {}),
  };
}

export function planPrivateBackupRetention(
  metas: CloudPrivateBackupMeta[],
  now = new Date(),
): { keep: CloudPrivateBackupMeta[]; prune: CloudPrivateBackupMeta[] } {
  const sorted = [...metas].sort((a, b) =>
    a.createdAtIso < b.createdAtIso ? 1 : a.createdAtIso > b.createdAtIso ? -1 : 0,
  );
  const keep = new Set<string>();
  const byDay = new Map<string, CloudPrivateBackupMeta>();
  const byWeek = new Map<string, CloudPrivateBackupMeta>();

  // Manual / keepForever backups are never auto-pruned.
  for (const meta of sorted) {
    if (meta.keepForever || meta.source === 'manual') keep.add(meta.id);
  }

  const automatic = sorted.filter((m) => m.source !== 'manual' && !m.keepForever);

  for (const meta of automatic) {
    const d = new Date(meta.createdAtIso);
    if (Number.isNaN(d.getTime())) continue;
    const dayKey = d.toISOString().slice(0, 10);
    if (!byDay.has(dayKey)) byDay.set(dayKey, meta);
    const weekStart = new Date(d);
    weekStart.setUTCDate(weekStart.getUTCDate() - weekStart.getUTCDay());
    const weekKey = weekStart.toISOString().slice(0, 10);
    if (!byWeek.has(weekKey)) byWeek.set(weekKey, meta);
  }

  const daily = [...byDay.values()]
    .sort((a, b) => (a.createdAtIso < b.createdAtIso ? 1 : -1))
    .slice(0, PRIVATE_CLOUD_BACKUP_RETENTION.keepDaily);
  const weekly = [...byWeek.values()]
    .sort((a, b) => (a.createdAtIso < b.createdAtIso ? 1 : -1))
    .slice(0, PRIVATE_CLOUD_BACKUP_RETENTION.keepWeekly);
  for (const m of [...daily, ...weekly, ...automatic.slice(0, 1)]) keep.add(m.id);

  // Soft cap on automatic only.
  for (const m of automatic) {
    const autoKept = [...keep].filter((id) =>
      automatic.some((row) => row.id === id),
    ).length;
    if (autoKept >= PRIVATE_CLOUD_BACKUP_RETENTION.maxSnapshots) break;
    keep.add(m.id);
  }

  // Never prune anything younger than 24h.
  const dayMs = 24 * 60 * 60 * 1000;
  for (const m of sorted) {
    if (now.getTime() - new Date(m.createdAtIso).getTime() < dayMs) keep.add(m.id);
  }

  // Never delete the sole remaining backup of any kind.
  if (sorted.length === 1) keep.add(sorted[0]!.id);

  return {
    keep: sorted.filter((m) => keep.has(m.id)),
    prune: sorted.filter((m) => !keep.has(m.id)),
  };
}

function classifyPrivateBackupListError(e: unknown): {
  reason: Exclude<PrivateCloudBackupListResult, { ok: true }>['reason'];
  availability: PrivateCloudAvailability;
  detail: string;
} {
  const detail = e instanceof Error ? e.message : String(e);
  const kind =
    e && typeof e === 'object' && 'kind' in e
      ? String((e as { kind?: string }).kind)
      : detail;
  if (
    kind === 'schema_missing' ||
    /migration_pending|schema_missing|PGRST205|42P01/i.test(detail)
  ) {
    return { reason: 'migration-pending', availability: 'migration-pending', detail };
  }
  if (
    kind === 'remote_permission' ||
    kind === 'session_expired' ||
    /remote_permission|42501|access.?denied|401|403/i.test(detail)
  ) {
    return { reason: 'access-denied', availability: 'access-denied', detail };
  }
  if (kind === 'local_quota' || /quota|413|507|storage/i.test(detail)) {
    return { reason: 'quota', availability: 'quota', detail };
  }
  if (kind === 'offline' || /network|fetch|offline|timeout/i.test(detail)) {
    return { reason: 'network', availability: 'network', detail };
  }
  return { reason: 'error', availability: 'network', detail };
}

export async function listPrivateCloudBackups(input?: {
  remote?: CloudRemote;
  userId?: string | null;
}): Promise<PrivateCloudBackupListResult> {
  const userId = input?.userId ?? getActiveCloudEngine().getState().user?.id ?? null;
  if (!userId) {
    return {
      ok: false,
      reason: 'not-signed-in',
      availability: 'not-signed-in',
    };
  }
  const remote = input?.remote;
  if (!remote?.listPrivateBackups) {
    return {
      ok: false,
      reason: 'remote-unsupported',
      availability: 'remote-unsupported',
    };
  }
  try {
    const backups = await remote.listPrivateBackups(userId);
    const sorted = [...backups].sort((a, b) =>
      a.createdAtIso < b.createdAtIso ? 1 : -1,
    );
    return {
      ok: true,
      backups: sorted,
      remoteAvailable: true,
      availability: sorted.length === 0 ? 'empty' : 'available',
    };
  } catch (e) {
    const classified = classifyPrivateBackupListError(e);
    return {
      ok: false,
      reason: classified.reason,
      availability: classified.availability,
      detail: classified.detail,
    };
  }
}

export async function createPrivateCloudBackup(input?: {
  storage?: KeyValueStorage;
  remote?: CloudRemote;
  userId?: string | null;
  label?: string | null;
  applyRetention?: boolean;
  source?: 'manual' | 'automatic';
  keepForever?: boolean;
}): Promise<CreatePrivateCloudBackupResult> {
  const storage = input?.storage ?? defaultKeyValueStorage;
  const userId = input?.userId ?? getActiveCloudEngine().getState().user?.id ?? null;
  if (!userId) return { ok: false, reason: 'not-signed-in' };
  const remote = input?.remote;
  if (!remote?.putPrivateBackup || !remote.listPrivateBackups) {
    return { ok: false, reason: 'remote-unsupported' };
  }
  const putPrivateBackup = remote.putPrivateBackup.bind(remote);
  const listPrivateBackups = remote.listPrivateBackups.bind(remote);
  const deletePrivateBackup = remote.deletePrivateBackup?.bind(remote);
  const source = input?.source ?? 'manual';

  try {
    return await cloudOperationCoordinator.runExclusive(
      'cloud-backup-create',
      userId,
      async (assertOwner) => {
        await assertOwner();
        const ownerBefore = await assertLiveOwner(storage, userId);
        if (ownerBefore !== true) return ownerBefore;

        const created = await createPersonalBackup({ storage, includeScore: !!remote.openingScoreRemote });
        await assertOwner();
        const ownerAfterCollect = await assertLiveOwner(storage, userId);
        if (ownerAfterCollect !== true) return ownerAfterCollect;

        // Dedup on docs payload, not wire text (timestamps/backupId change every export).
        const docsDigest =
          (created.envelope.integrity?.algorithm === 'sha256'
            ? created.envelope.integrity.digest
            : null) ?? (await docsIntegrityDigest(created.envelope.docs));
        const contentSha256 = created.envelope.scoreJournal
          ? await sha256Hex(JSON.stringify([docsDigest, created.envelope.scoreJournal.digest]))
          : docsDigest;
        const existing = await listPrivateBackups(userId);
        const dup = existing.find((row) => row.contentSha256 === contentSha256);
        if (dup) {
          return { ok: true as const, meta: dup, deduped: true };
        }

        await assertOwner();
        const ownerBeforeUpload = await assertLiveOwner(storage, userId);
        if (ownerBeforeUpload !== true) return ownerBeforeUpload;

        const record: CloudPrivateBackupRecord = {
          id: created.envelope.backupId,
          createdAtIso: created.envelope.createdAtIso,
          label: input?.label ?? (source === 'automatic' ? 'auto' : null),
          source,
          keepForever: input?.keepForever === true || source === 'manual',
          inventory: inventoryFromBackup(created.envelope.inventory),
          byteSize: created.byteSize,
          contentSha256,
          fileText: created.fileText,
        };

        let meta: CloudPrivateBackupMeta;
        try {
          meta = await putPrivateBackup(userId, record);
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          if (e instanceof CloudOperationError && e.httpStatus === 413) {
            return { ok: false as const, reason: 'too-large' as const };
          }
          if (/quota|413|507|storage/i.test(msg) || (e instanceof CloudOperationError && e.httpStatus === 507)) {
            return { ok: false as const, reason: 'quota' as const, detail: msg };
          }
          throw e;
        }

        // Only prune after the new copy exists remotely. Never remove the sole backup.
        if (input?.applyRetention !== false && deletePrivateBackup) {
          const listed = await listPrivateBackups(userId);
          if (listed.some((row) => row.id === meta.id || row.contentSha256 === contentSha256)) {
            const { prune } = planPrivateBackupRetention(listed);
            for (const row of prune) {
              if (row.id === meta.id) continue;
              try {
                await deletePrivateBackup(userId, row.id);
              } catch {
                /* best-effort retention */
              }
            }
          }
        }

        return { ok: true as const, meta, deduped: false };
      },
      { queue: false, liveStorage: storage },
    );
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (msg.startsWith('cloud_op_blocked:')) {
      return { ok: false, reason: 'busy', detail: msg };
    }
    if (msg === 'score_attachment_too_large') return { ok: false, reason: 'too-large' };
    return { ok: false, reason: 'error', detail: msg };
  }
}

/**
 * At most one automatic private cloud backup per UTC day when data changed.
 * Respects Wi-Fi preference, skips during exercises / space switches.
 */
export async function maybeCreateAutomaticPrivateCloudBackup(input?: {
  storage?: KeyValueStorage;
  remote?: CloudRemote;
  userId?: string | null;
  /** When true, an exercise / training session is active — skip. */
  exerciseActive?: boolean;
  allowCellular?: boolean;
}): Promise<CreatePrivateCloudBackupResult> {
  const storage = input?.storage ?? defaultKeyValueStorage;
  if (input?.exerciseActive) {
    return { ok: false, reason: 'exercise-active' };
  }
  const transfer = await decideCloudTransfer(input?.allowCellular === true);
  if (transfer.offline) return { ok: false, reason: 'deferred', detail: 'offline' };
  if (transfer.defer) return { ok: false, reason: 'deferred', detail: 'waiting_wifi' };

  const day = new Date().toISOString().slice(0, 10);
  const lastDay = await storage.getItem(PRIVATE_CLOUD_AUTO_BACKUP_DAY_KEY);
  if (lastDay === day) {
    return { ok: false, reason: 'unchanged', detail: 'already-today' };
  }

  const result = await createPrivateCloudBackup({
    storage,
    remote: input?.remote,
    userId: input?.userId,
    source: 'automatic',
    keepForever: false,
    label: `auto-${day}`,
  });
  if (result.ok) {
    if (result.deduped) {
      // Identical snapshot — still mark the day so we do not retry endlessly.
      await storage.setItem(PRIVATE_CLOUD_AUTO_BACKUP_DAY_KEY, day);
      return { ok: false, reason: 'unchanged', detail: 'deduped' };
    }
    await storage.setItem(PRIVATE_CLOUD_AUTO_BACKUP_DAY_KEY, day);
  }
  return result;
}

export async function restorePrivateCloudBackup(input: {
  backupId: string;
  storage?: KeyValueStorage;
  remote?: CloudRemote;
  userId?: string | null;
  acceptAccountMismatch?: boolean;
}): Promise<RestoreReport> {
  const storage = input.storage ?? defaultKeyValueStorage;
  const userId = input.userId ?? getActiveCloudEngine().getState().user?.id ?? null;
  if (!userId) {
    return {
      ok: false,
      reason: 'read-error',
      detail: 'not-signed-in',
      rolledBack: false,
      safetyBackupKey: null,
    };
  }
  const remote = input.remote;
  if (!remote?.getPrivateBackup) {
    return {
      ok: false,
      reason: 'read-error',
      detail: 'remote-unsupported',
      rolledBack: false,
      safetyBackupKey: null,
    };
  }

  try {
    return await cloudOperationCoordinator.runExclusive(
      'cloud-backup-restore',
      userId,
      async (assertOwner) => {
        await assertOwner();
        const record = await remote.getPrivateBackup!(userId, input.backupId);
        if (!record?.fileText) {
          return {
            ok: false as const,
            reason: 'corrupt' as const,
            detail: 'missing-backup',
            rolledBack: false,
            safetyBackupKey: null,
          };
        }
        await assertOwner();
        return restorePersonalBackup({
          raw: record.fileText,
          storage,
          acceptAccountMismatch: input.acceptAccountMismatch,
          expectedOwnerId: userId,
          expectedV2ContentSha256: record.contentSha256,
          skipExclusiveLock: true,
          assertCoordinatorOwner: assertOwner,
        });
      },
      { liveStorage: storage },
    );
  } catch (e) {
    return {
      ok: false,
      reason: 'apply-failed',
      detail: e instanceof Error ? e.message : String(e),
      rolledBack: false,
      safetyBackupKey: null,
    };
  }
}

/** Rough storage estimate for docs (bytes transferred ≈ gzip .anychess size). */
export function estimatePrivateBackupStorageBytes(
  backups: CloudPrivateBackupMeta[],
): number {
  return backups.reduce((sum, b) => sum + (b.byteSize || 0), 0);
}
