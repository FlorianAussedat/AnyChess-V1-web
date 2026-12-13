import { MemoryKeyValueStorage, type KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { sourceKey } from '../gameLibrary/sqlite/migrationSource.ts';

/**
 * Lab KV: Memory for Node unit tests; optional AsyncStorage backend on device.
 * Supports corruption / CursorWindow / disk-full injection without touching
 * production stores (package isolation already separates sandboxes).
 */
export class StorageLabKeyValue implements KeyValueStorage {
  locked = false;
  writes = 0;
  unreadable = false;
  private readonly inner: KeyValueStorage;

  constructor(inner: KeyValueStorage = new MemoryKeyValueStorage()) {
    this.inner = inner;
  }

  async diagnoseStorage() {
    if (!this.inner.diagnoseStorage) throw new Error('diagnoseStorage_unavailable');
    return this.inner.diagnoseStorage();
  }

  async getItem(key: string): Promise<string | null> {
    if (this.unreadable && key === sourceKey) throw new Error('CursorWindow');
    return this.inner.getItem(key);
  }

  async setItem(key: string, value: string): Promise<void> {
    if (this.locked) {
      this.writes++;
      throw new Error('quota');
    }
    await this.inner.setItem(key, value);
  }

  async removeItem(key: string): Promise<void> {
    if (this.locked) {
      this.writes++;
      throw new Error('quota');
    }
    await this.inner.removeItem(key);
  }

  async updateItem(
    key: string,
    updater: (current: string | null) => string | null,
  ): Promise<void> {
    if (this.locked) {
      this.writes++;
      throw new Error('quota');
    }
    if (this.inner.updateItem) {
      await this.inner.updateItem(key, updater);
      return;
    }
    const current = await this.inner.getItem(key);
    const next = updater(current);
    if (next == null) await this.inner.removeItem(key);
    else await this.inner.setItem(key, next);
  }

  async getAllKeys(): Promise<readonly string[]> {
    if (!this.inner.getAllKeys) throw new Error('getAllKeys_unavailable');
    return this.inner.getAllKeys();
  }

  async multiRemove(keys: string[]): Promise<void> {
    for (const key of keys) await this.removeItem(key);
  }

  async inject(key: string, value: string | null): Promise<void> {
    const was = this.locked;
    this.locked = false;
    try {
      if (value == null) await this.inner.removeItem(key);
      else await this.inner.setItem(key, value);
    } finally {
      this.locked = was;
    }
  }
}

/** Node / unit-test backend. */
export function createMemoryLabKv(): StorageLabKeyValue {
  return new StorageLabKeyValue(new MemoryKeyValueStorage());
}
