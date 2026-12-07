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

/** Soft retention: keep recent dailies + weeklies without paid tiers. */
export const PRIVATE_CLOUD_BACKUP_RETENTION = {
  keepDaily: 7,
  keepWeekly: 4,
  maxSnapshots: 14,
} as const;

export type PrivateCloudBackupListResult =
  | { ok: true; backups: CloudPrivateBackupMeta[]; remoteAvailable: boolean }
  | { ok: false; reason: 'not-signed-in' | 'remote-unsupported' | 'error'; detail?: string };

export type CreatePrivateCloudBackupResult =
  | { ok: true; meta: CloudPrivateBackupMeta; deduped: boolean }
  | {
      ok: false;
      reason:
        | 'not-signed-in'
        | 'remote-unsupported'
        | 'quota'
        | 'error'
        | 'busy';
      detail?: string;
    };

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

  for (const meta of sorted) {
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
  for (const m of [...daily, ...weekly, ...sorted.slice(0, 1)]) keep.add(m.id);

  // Soft cap.
  for (const m of sorted) {
    if (keep.size >= PRIVATE_CLOUD_BACKUP_RETENTION.maxSnapshots) break;
    keep.add(m.id);
  }

  // Never prune anything younger than 24h when under the soft cap.
  const dayMs = 24 * 60 * 60 * 1000;
  for (const m of sorted) {
    if (now.getTime() - new Date(m.createdAtIso).getTime() < dayMs) keep.add(m.id);
  }

  return {
    keep: sorted.filter((m) => keep.has(m.id)),
    prune: sorted.filter((m) => !keep.has(m.id)),
  };
}

export async function listPrivateCloudBackups(input?: {
  remote?: CloudRemote;
  userId?: string | null;
}): Promise<PrivateCloudBackupListResult> {
  const userId = input?.userId ?? getActiveCloudEngine().getState().user?.id ?? null;
  if (!userId) return { ok: false, reason: 'not-signed-in' };
  const remote = input?.remote;
  if (!remote?.listPrivateBackups) {
    return { ok: true, backups: [], remoteAvailable: false };
  }
  try {
    const backups = await remote.listPrivateBackups(userId);
    return {
      ok: true,
      backups: [...backups].sort((a, b) =>
        a.createdAtIso < b.createdAtIso ? 1 : -1,
      ),
      remoteAvailable: true,
    };
  } catch (e) {
    return {
      ok: false,
      reason: 'error',
      detail: e instanceof Error ? e.message : String(e),
    };
  }
}

export async function createPrivateCloudBackup(input?: {
  storage?: KeyValueStorage;
  remote?: CloudRemote;
  userId?: string | null;
  label?: string | null;
  applyRetention?: boolean;
}): Promise<CreatePrivateCloudBackupResult> {
  const storage = input?.storage ?? defaultKeyValueStorage;
  const userId = input?.userId ?? getActiveCloudEngine().getState().user?.id ?? null;
  if (!userId) return { ok: false, reason: 'not-signed-in' };
  const remote = input?.remote;
  if (!remote?.putPrivateBackup || !remote.listPrivateBackups) {
    return { ok: false, reason: 'remote-unsupported' };
  }

  try {
    // Creation is a coherent local snapshot + remote insert. Avoid taking the
    // sync lock so an in-flight transfer cannot block a manual backup.
    if (cloudOperationCoordinator.getLock()?.kind === 'personal-restore' ||
      cloudOperationCoordinator.getLock()?.kind === 'cloud-backup-restore' ||
      cloudOperationCoordinator.getLock()?.kind === 'boot-recovery') {
      return {
        ok: false,
        reason: 'busy',
        detail: cloudOperationCoordinator.getLock()?.kind,
      };
    }

    const created = await createPersonalBackup({ storage });
    // Dedup on docs payload, not wire text (timestamps/backupId change every export).
    const contentSha256 =
      (created.envelope.integrity?.algorithm === 'sha256'
        ? created.envelope.integrity.digest
        : null) ?? (await docsIntegrityDigest(created.envelope.docs));
    const existing = await remote.listPrivateBackups(userId);
    const dup = existing.find((row) => row.contentSha256 === contentSha256);
    if (dup) {
      return { ok: true, meta: dup, deduped: true };
    }

    const record: CloudPrivateBackupRecord = {
      id: created.envelope.backupId,
      createdAtIso: created.envelope.createdAtIso,
      label: input?.label ?? null,
      inventory: inventoryFromBackup(created.envelope.inventory),
      byteSize: created.byteSize,
      contentSha256,
      fileText: created.fileText,
    };

    let meta: CloudPrivateBackupMeta;
    try {
      meta = await remote.putPrivateBackup(userId, record);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (/quota|413|507|storage/i.test(msg)) {
        return { ok: false, reason: 'quota', detail: msg };
      }
      throw e;
    }

    if (input?.applyRetention !== false && remote.deletePrivateBackup) {
      const listed = await remote.listPrivateBackups(userId);
      const { prune } = planPrivateBackupRetention(listed);
      for (const row of prune) {
        try {
          await remote.deletePrivateBackup(userId, row.id);
        } catch {
          /* best-effort retention */
        }
      }
    }

    return { ok: true, meta, deduped: false };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, reason: 'error', detail: msg };
  }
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
        assertOwner();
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
        assertOwner();
        return restorePersonalBackup({
          raw: record.fileText,
          storage,
          acceptAccountMismatch: input.acceptAccountMismatch,
          expectedOwnerId: userId,
          skipExclusiveLock: true,
          assertCoordinatorOwner: assertOwner,
        });
      },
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
