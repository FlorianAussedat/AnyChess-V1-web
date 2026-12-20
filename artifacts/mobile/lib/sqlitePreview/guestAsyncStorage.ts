/**
 * Metro stand-in for @react-native-async-storage/async-storage.
 * Historical modules keep their import path; every read and write lands in
 * guest SQLite kv_docs. The native AsyncStorage module is not loaded.
 */
import { guestKeyValueStorage } from './guestKeyValueStorage.ts';

const AsyncStorage = {
  getItem(key: string): Promise<string | null> {
    return guestKeyValueStorage.getItem(key);
  },
  setItem(key: string, value: string): Promise<void> {
    return guestKeyValueStorage.setItem(key, value);
  },
  removeItem(key: string): Promise<void> {
    return guestKeyValueStorage.removeItem(key);
  },
  async multiGet(keys: readonly string[]): Promise<[string, string | null][]> {
    const pairs: [string, string | null][] = [];
    for (const key of keys) pairs.push([key, await guestKeyValueStorage.getItem(key)]);
    return pairs;
  },
  async multiSet(pairs: readonly [string, string][]): Promise<void> {
    for (const [key, value] of pairs) await guestKeyValueStorage.setItem(key, value);
  },
  async multiRemove(keys: readonly string[]): Promise<void> {
    await guestKeyValueStorage.multiRemove([...keys]);
  },
  getAllKeys(): Promise<readonly string[]> {
    return guestKeyValueStorage.getAllKeys();
  },
  async clear(): Promise<void> {
    const keys = await guestKeyValueStorage.getAllKeys();
    await guestKeyValueStorage.multiRemove([...keys]);
  },
};

export default AsyncStorage;
