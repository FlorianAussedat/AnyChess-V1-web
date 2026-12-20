/**
 * Key–value documents on the admitted guest SQLite database.
 * Preferences, activity sessions, records, and other historical documents
 * persist here. No AsyncStorage backend.
 */
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { withGuestDatabase } from './guestAccess.ts';

export class GuestKeyValueStorage implements KeyValueStorage {
  async getItem(key: string): Promise<string | null> {
    return withGuestDatabase(async (db) => {
      const row = await db.getFirst<{ value: string }>('SELECT value FROM kv_docs WHERE key = ?', [key]);
      return row?.value ?? null;
    });
  }

  async setItem(key: string, value: string): Promise<void> {
    await this.updateItem(key, () => value);
  }

  async removeItem(key: string): Promise<void> {
    await this.updateItem(key, () => null);
  }

  async updateItem(key: string, update: (current: string | null) => string | null): Promise<void> {
    await withGuestDatabase(async (db) => {
      await db.withTransaction(async (tx) => {
        const row = await tx.getFirst<{ value: string }>('SELECT value FROM kv_docs WHERE key = ?', [key]);
        const next = update(row?.value ?? null);
        if (next === null) await tx.run('DELETE FROM kv_docs WHERE key = ?', [key]);
        else {
          await tx.run(
            `INSERT INTO kv_docs (key, value) VALUES (?, ?)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
            [key, next],
          );
        }
      });
    });
  }

  async multiRemove(keys: string[]): Promise<void> {
    for (const key of keys) await this.removeItem(key);
  }

  async getAllKeys(): Promise<readonly string[]> {
    return withGuestDatabase(async (db) => {
      const rows = await db.getAll<{ key: string }>('SELECT key FROM kv_docs ORDER BY key');
      return rows.map((row) => row.key);
    });
  }
}

export const guestKeyValueStorage = new GuestKeyValueStorage();
