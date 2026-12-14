import { MemoryKeyValueStorage, type KeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { StorageLabKeyValue } from '../../storageLab/labKv.ts';
import { isStorageLabRuntime } from '../../storageLab/environment.ts';
import { requireProof as check } from './historicalLibrary.ts';

// Deliberately not a public environment variable, deep link or user preference.
// Enabling an isolated Android rehearsal requires a separate reviewed change.
export const ANDROID_PRODUCT_REHEARSAL: boolean = false;
export function rehearsalKind(kv: KeyValueStorage) {
  if (
    typeof process !== 'undefined' &&
    process.release?.name === 'node' &&
    kv instanceof MemoryKeyValueStorage
  )
    return 'node' as const;
  check(
    ANDROID_PRODUCT_REHEARSAL && isStorageLabRuntime() && kv instanceof StorageLabKeyValue,
    'synthetic_only',
  );
  return 'android_storage_lab' as const;
}
