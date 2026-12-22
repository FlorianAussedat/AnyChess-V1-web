/**
 * Metro stand-in for @react-native-async-storage/async-storage.
 * Historical modules keep their import path; every read and write lands in
 * guest SQLite kv_docs as a complete document. The native module is not loaded.
 * The facade serves only the owner session bound explicitly at admission.
 * It never binds itself, and a cleared or closed session cannot be reused.
 */
import { bindOwnerKeyValueStorage, type GuestKeyValueStorage } from './guestKeyValueStorage.ts';
import {
  assertOwnerSessionActive,
  liveOwnerSession,
  requireActiveOwnerSession,
  type OwnerSessionContext,
} from './ownerSessionContext.ts';
import { registerGlobalAsyncStorageFacade, setGlobalAsyncStorageFacadeReady } from './ownerStorageOperation.ts';
import { SqlitePreviewError } from './errors.ts';

let bound: GuestKeyValueStorage | null = null;
let boundSession: OwnerSessionContext | null = null;

function stale(): never {
  throw new SqlitePreviewError('sqlitepreview_stale_session');
}

export function bindGuestAsyncStorageSession(context: OwnerSessionContext = requireActiveOwnerSession()): void {
  assertOwnerSessionActive(context);
  const live = liveOwnerSession();
  if (!live || live.id !== context.id) stale();
  bound = bindOwnerKeyValueStorage(context);
  boundSession = context;
  setGlobalAsyncStorageFacadeReady(true);
}

export function waitForGuestAsyncStorageSession(): Promise<void> {
  return Promise.resolve();
}

export function clearGuestAsyncStorageSession(): void {
  bound = null;
  boundSession = null;
  setGlobalAsyncStorageFacadeReady(false);
}

function storage(): GuestKeyValueStorage {
  const session = boundSession;
  const live = liveOwnerSession();
  if (!bound || !session || !live || live.id !== session.id) stale();
  assertOwnerSessionActive(session);
  return bound;
}

const AsyncStorage = {
  async getItem(key: string): Promise<string | null> {
    const sessionStorage = storage();
    return sessionStorage.getItem(key);
  },
  async setItem(key: string, value: string): Promise<void> {
    const sessionStorage = storage();
    return sessionStorage.setItem(key, value);
  },
  async removeItem(key: string): Promise<void> {
    const sessionStorage = storage();
    return sessionStorage.removeItem(key);
  },
  async updateItem(key: string, update: (current: string | null) => string | null): Promise<void> {
    const sessionStorage = storage();
    return sessionStorage.updateItem(key, update);
  },
  async multiGet(keys: readonly string[]): Promise<[string, string | null][]> {
    const sessionStorage = storage();
    const pairs: [string, string | null][] = [];
    for (const key of keys) pairs.push([key, await sessionStorage.getItem(key)]);
    return pairs;
  },
  async multiSet(pairs: readonly [string, string][]): Promise<void> {
    const sessionStorage = storage();
    return sessionStorage.multiSet(pairs);
  },
  async multiRemove(keys: readonly string[]): Promise<void> {
    const sessionStorage = storage();
    return sessionStorage.multiRemove([...keys]);
  },
  async getAllKeys(): Promise<readonly string[]> {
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
