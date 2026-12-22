/**
 * Key–value documents on the admitted guest SQLite database.
 * Each document is stored whole. No shared-block packing.
 * A storage reference captured for one owner session cannot read or write the next owner.
 */
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { guestRestoreInProgress, withGuestDatabase } from './guestAccess.ts';
import { SqlitePreviewError } from './errors.ts';
import {
  assertOwnerSessionActive,
  requireActiveOwnerSession,
  runInOwnerSession,
  type OwnerSessionContext,
} from './ownerSessionContext.ts';

let multiSetFault: ((index: number) => void) | null = null;

export function setGuestMultiSetFaultForTests(next: ((index: number) => void) | null): void {
  multiSetFault = next;
}

export class GuestKeyValueStorage implements KeyValueStorage {
  private readonly bound: OwnerSessionContext | null;

  constructor(bound: OwnerSessionContext | null = null) {
    this.bound = bound;
  }

  private async onSession<T>(work: () => Promise<T>): Promise<T> {
    if (guestRestoreInProgress()) throw new SqlitePreviewError('sqlitepreview_restore_in_progress');
    if (!this.bound) return runInOwnerSession(work);
    return runInOwnerSession(async (context) => {
      assertOwnerSessionActive(this.bound!);
      if (context.id !== this.bound!.id) throw new Error('sqlitepreview_stale_session');
      return work();
    });
  }

  async getItem(key: string): Promise<string | null> {
    return this.onSession(() =>
      withGuestDatabase(async (db) => {
        const row = await db.getFirst<{ value: string }>('SELECT value FROM kv_docs WHERE key = ?', [key]);
        return row?.value ?? null;
      }),
    );
  }

  async setItem(key: string, value: string): Promise<void> {
    await this.updateItem(key, () => value);
  }

  async removeItem(key: string): Promise<void> {
    await this.updateItem(key, () => null);
  }

  async updateItem(key: string, update: (current: string | null) => string | null): Promise<void> {
    await this.onSession(() =>
      withGuestDatabase(async (db) => {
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
          const reread = await tx.getFirst<{ value: string }>('SELECT value FROM kv_docs WHERE key = ?', [key]);
          if ((reread?.value ?? null) !== next) throw new Error('sqlitepreview_document_unreadable');
        });
      }),
    );
  }

  async multiSet(pairs: readonly [string, string][]): Promise<void> {
    await this.onSession(() =>
      withGuestDatabase(async (db) => {
        await db.withTransaction(async (tx) => {
          for (const [index, [key, value]] of pairs.entries()) {
            multiSetFault?.(index);
            await tx.run(
              `INSERT INTO kv_docs (key, value) VALUES (?, ?)
               ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
              [key, value],
            );
            const reread = await tx.getFirst<{ value: string }>('SELECT value FROM kv_docs WHERE key = ?', [key]);
            if (reread?.value !== value) throw new Error('sqlitepreview_document_unreadable');
          }
        });
      }),
    );
  }

  async multiRemove(keys: string[]): Promise<void> {
    await this.onSession(() =>
      withGuestDatabase(async (db) => {
        await db.withTransaction(async (tx) => {
          for (const key of keys) await tx.run('DELETE FROM kv_docs WHERE key = ?', [key]);
        });
      }),
    );
  }

  async getAllKeys(): Promise<readonly string[]> {
    return this.onSession(() =>
      withGuestDatabase(async (db) => {
        const rows = await db.getAll<{ key: string }>('SELECT key FROM kv_docs ORDER BY key');
        return rows.map((row) => row.key);
      }),
    );
  }
}

export const guestKeyValueStorage = new GuestKeyValueStorage();

/** Storage facade tied to the owner session that was live when the reference was taken. */
export function captureOwnerKeyValueStorage(): GuestKeyValueStorage {
  return new GuestKeyValueStorage(requireActiveOwnerSession());
}
