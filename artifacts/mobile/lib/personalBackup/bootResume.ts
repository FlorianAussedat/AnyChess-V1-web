/**
 * App-boot recovery for interrupted personal restore + persisted cloud hold.
 */
import { defaultKeyValueStorage } from '../storage/AsyncKeyValueStorage.ts';
import { cloudSyncEngine } from '../cloud/cloudStore.ts';
import { reloadStoresAfterPersonalRestore } from './reloadAfterRestore.ts';
import { resumeInterruptedPersonalRestore } from './restoreJournal.ts';

let started = false;

/** Idempotent: safe to call once after storage migrations. */
export function schedulePersonalBackupBootResume(): void {
  if (started) return;
  started = true;
  void resumeInterruptedPersonalRestore(defaultKeyValueStorage, {
    applyHold: () => cloudSyncEngine.beginPersonalBackupHold(),
    reload: async (storage) => {
      await reloadStoresAfterPersonalRestore(storage);
    },
  }).catch(() => {
    // Never block boot; hold/journal remain for the next attempt.
    try {
      cloudSyncEngine.beginPersonalBackupHold();
    } catch {
      /* ignore */
    }
  });
}
