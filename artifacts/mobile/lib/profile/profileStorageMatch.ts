/**
 * The profile screen writes through the product default storage.
 * On SQLite, the live ProfileStore is bound to the owner session storage.
 * Those two references address the same documents, but they are not the same object.
 */
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { isProductDefaultStorage } from '../storage/ownerStorageBinding.ts';
import { isSqlitePreviewRuntime } from '../sqlitePreview/runtime.ts';
import { liveOwnerSession } from '../sqlitePreview/ownerSessionContext.ts';
import { GuestKeyValueStorage } from '../sqlitePreview/guestKeyValueStorage.ts';

function ownerDocumentStorage(storage: KeyValueStorage): boolean {
  return isProductDefaultStorage(storage) || storage instanceof GuestKeyValueStorage;
}

export function profileStorageMatches(
  storeStorage: KeyValueStorage,
  candidate: KeyValueStorage,
): boolean {
  if (candidate === storeStorage) return true;
  if (!isSqlitePreviewRuntime()) return false;
  const live = liveOwnerSession();
  if (!live || live.lifecycle !== 'active') return false;
  return ownerDocumentStorage(storeStorage) && ownerDocumentStorage(candidate);
}
