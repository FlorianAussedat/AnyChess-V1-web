/**
 * Metro stand-in for @react-native-async-storage/async-storage.
 * Historical modules keep their import path; every read and write lands in
 * guest SQLite kv_docs as a complete document. The native module is not loaded.
 * The facade is bound to the admitted owner session. An old binding refuses use
 * after that session closes, including when another owner is already admitted.
 */
import { bindOwnerKeyValueStorage, type GuestKeyValueStorage } from './guestKeyValueStorage.ts';
import { requireActiveOwnerSession, type OwnerSessionContext } from './ownerSessionContext.ts';

let bound: GuestKeyValueStorage | null = null;
let boundSessionId: number | null = null;

export function bindGuestAsyncStorageSession(context: OwnerSessionContext = requireActiveOwnerSession()): void {
  bound = bindOwnerKeyValueStorage(context);
  boundSessionId = context.id;
}

export function clearGuestAsyncStorageSession(): void {
  bound = null;
  boundSessionId = null;
}

function storage(): GuestKeyValueStorage {
  if (!bound || boundSessionId == null) {
    bindGuestAsyncStorageSession();
  }
  return bound!;
}

const AsyncStorage = {
  getItem(key: string): Promise<string | null> {
    return storage().getItem(key);
  },
  setItem(key: string, value: string): Promise<void> {
    return storage().setItem(key, value);
  },
  removeItem(key: string): Promise<void> {
    return storage().removeItem(key);
  },
  updateItem(key: string, update: (current: string | null) => string | null): Promise<void> {
    return storage().updateItem(key, update);
  },
  async multiGet(keys: readonly string[]): Promise<[string, string | null][]> {
    const sessionStorage = storage();
    const pairs: [string, string | null][] = [];
    for (const key of keys) pairs.push([key, await sessionStorage.getItem(key)]);
    return pairs;
  },
  multiSet(pairs: readonly [string, string][]): Promise<void> {
    return storage().multiSet(pairs);
  },
  multiRemove(keys: readonly string[]): Promise<void> {
    return storage().multiRemove([...keys]);
  },
  getAllKeys(): Promise<readonly string[]> {
    return storage().getAllKeys();
  },
  async clear(): Promise<void> {
    const sessionStorage = storage();
    const keys = await sessionStorage.getAllKeys();
    await sessionStorage.multiRemove([...keys]);
  },
};

export default AsyncStorage;
