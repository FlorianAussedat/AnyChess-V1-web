import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import {
  CLOUD_ACTIVE_USER_KEY,
  GUEST_OWNER_ID,
} from '../cloud/syncableKeys.ts';
import type { LastPersonalBackupMeta } from './types.ts';

/** Legacy global key (pre account-scoped). Readable without writing. */
export const PERSONAL_BACKUP_LAST_EXPORT_KEY =
  'anychess.personalBackup.lastExport.v1';

export function personalBackupLastExportKey(ownerId: string): string {
  return `anychess.personalBackup.lastExport.${ownerId}.v1`;
}

function parseMeta(raw: string | null): LastPersonalBackupMeta | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as LastPersonalBackupMeta;
    if (
      parsed?.version !== 1 ||
      typeof parsed.backupId !== 'string' ||
      typeof parsed.createdAtIso !== 'string' ||
      typeof parsed.filename !== 'string' ||
      typeof parsed.byteSize !== 'number' ||
      typeof parsed.ownerId !== 'string'
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function readLastPersonalBackupMeta(
  storage: KeyValueStorage,
  ownerId?: string,
): Promise<LastPersonalBackupMeta | null> {
  const owner =
    ownerId ??
    (await storage.getItem(CLOUD_ACTIVE_USER_KEY)) ??
    GUEST_OWNER_ID;
  const scoped = parseMeta(
    await storage.getItem(personalBackupLastExportKey(owner)),
  );
  if (scoped && scoped.ownerId === owner) return scoped;

  // One-shot migration from legacy unscoped key.
  const legacy = parseMeta(
    await storage.getItem(PERSONAL_BACKUP_LAST_EXPORT_KEY),
  );
  // Read path never writes. A saturated store must still be able to recover
  // the last known metadata when the bytes remain readable.
  if (legacy && legacy.ownerId === owner) {
    return legacy;
  }
  return null;
}

export async function writeLastPersonalBackupMeta(
  storage: KeyValueStorage,
  meta: LastPersonalBackupMeta,
): Promise<void> {
  await storage.setItem(
    personalBackupLastExportKey(meta.ownerId),
    JSON.stringify(meta),
  );
}
