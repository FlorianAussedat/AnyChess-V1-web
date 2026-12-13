import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { StorageLabKeyValue } from './labKv.ts';

/**
 * Durable KV for force-stop resume on device. Uses AsyncStorage inside the
 * storagelab package sandbox only (never shared with app/preview/dev).
 */
export async function createAsyncStorageLabKv(): Promise<StorageLabKeyValue> {
  const mod = await import('@react-native-async-storage/async-storage');
  const AsyncStorage = mod.default;
  const prefix = 'anychess.storagelab.kv.';
  const backend: KeyValueStorage = {
    async getItem(key) {
      return AsyncStorage.getItem(prefix + key);
    },
    async setItem(key, value) {
      await AsyncStorage.setItem(prefix + key, value);
    },
    async removeItem(key) {
      await AsyncStorage.removeItem(prefix + key);
    },
    async getAllKeys() {
      const keys = await AsyncStorage.getAllKeys();
      return keys
        .filter((k) => k.startsWith(prefix))
        .map((k) => k.slice(prefix.length));
    },
    async multiRemove(keys) {
      await AsyncStorage.multiRemove(keys.map((k) => prefix + k));
    },
  };
  return new StorageLabKeyValue(backend);
}
