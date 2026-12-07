import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import type { LastPersonalBackupMeta } from './types.ts';

/** Local-only stamp of the last successfully written .anychess file (not cloud). */
export const PERSONAL_BACKUP_LAST_EXPORT_KEY =
  'anychess.personalBackup.lastExport.v1';

export async function readLastPersonalBackupMeta(
  storage: KeyValueStorage,
): Promise<LastPersonalBackupMeta | null> {
  const raw = await storage.getItem(PERSONAL_BACKUP_LAST_EXPORT_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as LastPersonalBackupMeta;
    if (
      parsed?.version !== 1 ||
      typeof parsed.backupId !== 'string' ||
      typeof parsed.createdAtIso !== 'string' ||
      typeof parsed.filename !== 'string' ||
      typeof parsed.byteSize !== 'number'
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function writeLastPersonalBackupMeta(
  storage: KeyValueStorage,
  meta: LastPersonalBackupMeta,
): Promise<void> {
  await storage.setItem(PERSONAL_BACKUP_LAST_EXPORT_KEY, JSON.stringify(meta));
}
