/**
 * Metro stand-in for @react-native-async-storage/async-storage.
 * Historical modules keep their import path; every read and write lands in
 * guest SQLite kv_docs as a complete document. The native module is not loaded.
 * Each call captures the facade bound at that instant. A deferred business
 * operation must keep the storage captured when it was requested.
 */
import { bindOwnerKeyValueStorage, type GuestKeyValueStorage } from './guestKeyValueStorage.ts';
import { requireActiveOwnerSession, type OwnerSessionContext } from './ownerSessionContext.ts';
import { registerGlobalAsyncStorageFacade } from './ownerStorageOperation.ts';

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
    const sessionStorage = storage();
    return sessionStorage.getItem(key);
  },
  setItem(key: string, value: string): Promise<void> {
    const sessionStorage = storage();
    return sessionStorage.setItem(key, value);
  },
  removeItem(key: string): Promise<void> {
    const sessionStorage = storage();
    return sessionStorage.removeItem(key);
  },
  updateItem(key: string, update: (current: string | null) => string | null): Promise<void> {
    const sessionStorage = storage();
    return sessionStorage.updateItem(key, update);
  },
  async multiGet(keys: readonly string[]): Promise<[string, string | null][]> {
    const sessionStorage = storage();
    const pairs: [string, string | null][] = [];
    for (const key of keys) pairs.push([key, await sessionStorage.getItem(key)]);
    return pairs;
  },
  multiSet(pairs: readonly [string, string][]): Promise<void> {
    const sessionStorage = storage();
    return sessionStorage.multiSet(pairs);
  },
  multiRemove(keys: readonly string[]): Promise<void> {
    const sessionStorage = storage();
    return sessionStorage.multiRemove([...keys]);
  },
  getAllKeys(): Promise<readonly string[]> {
    const sessionStorage = storage();
    return sessionStorage.getAllKeys();
  },
  async clear(): Promise<void> {
    const sessionStorage = storage();
    const keys = await sessionStorage.getAllKeys();
    await sessionStorage.multiRemove([...keys]);
  },
};

registerGlobalAsyncStorageFacade(AsyncStorage);

export default AsyncStorage;
