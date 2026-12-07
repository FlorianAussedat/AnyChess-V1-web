import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { defaultKeyValueStorage } from '../storage/AsyncKeyValueStorage.ts';
import {
  CLOUD_ACTIVE_USER_KEY,
  GUEST_OWNER_ID,
} from '../cloud/syncableKeys.ts';
import { readSyncableDocs } from '../cloud/accountSpace.ts';
import { profileStore } from '../profile/ProfileStore.ts';
import { buildBackupInventory } from './inventory.ts';
import { backupFilename, buildEnvelope, encodeBackupFile } from './format.ts';
import type {
  AnyChessBackupEnvelope,
  BackupCreateProgress,
  LastPersonalBackupMeta,
} from './types.ts';

export type CreatePersonalBackupResult = {
  envelope: AnyChessBackupEnvelope;
  fileText: string;
  filename: string;
  byteSize: number;
  meta: LastPersonalBackupMeta;
};

export async function createPersonalBackup(input?: {
  storage?: KeyValueStorage;
  onProgress?: (p: BackupCreateProgress) => void;
  compression?: 'none' | 'gzip';
  now?: Date;
}): Promise<CreatePersonalBackupResult> {
  const storage = input?.storage ?? defaultKeyValueStorage;
  const onProgress = input?.onProgress;
  onProgress?.({ phase: 'collect', ratio: 0.05 });

  const ownerId =
    (await storage.getItem(CLOUD_ACTIVE_USER_KEY)) ?? GUEST_OWNER_ID;
  let username: string | null = null;
  try {
    username = profileStore.getProfile()?.username ?? null;
  } catch {
    username = null;
  }

  const docs = await readSyncableDocs(storage);
  onProgress?.({ phase: 'collect', ratio: 0.55 });
  const inventory = buildBackupInventory(docs);
  onProgress?.({ phase: 'encode', ratio: 0.7 });

  const now = input?.now ?? new Date();
  const envelope = buildEnvelope({
    docs,
    inventory,
    accountScope: { ownerId, username },
    createdAtIso: now.toISOString(),
    compression: input?.compression ?? 'gzip',
  });
  const fileText = encodeBackupFile(envelope);
  const filename = backupFilename(now);
  const byteSize = fileText.length;
  onProgress?.({ phase: 'write', ratio: 0.9 });

  // Meta is written only after the file is successfully saved/shared (UI).
  const meta: LastPersonalBackupMeta = {
    version: 1,
    backupId: envelope.backupId,
    createdAtIso: envelope.createdAtIso,
    filename,
    byteSize,
    inventory,
    ownerId,
  };
  onProgress?.({ phase: 'done', ratio: 1 });

  return { envelope, fileText, filename, byteSize, meta };
}
