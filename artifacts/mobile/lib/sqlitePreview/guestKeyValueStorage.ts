/**
 * Key–value documents on the admitted guest SQLite database.
 * Each document is stored whole. No shared-block packing.
 * A storage reference is usable only for the owner session bound at construction.
 * An unbound reference never resolves the live session.
 */
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import {
  guestCloseGeneration,
  guestOwnerCloseAdmissionClosed,
  guestOwnerCloseFlushActive,
  guestRestoreInProgress,
  withGuestDatabase,
} from './guestAccess.ts';
import { SqlitePreviewError } from './errors.ts';
import {
  assertOwnerSessionActive,
  liveOwnerSession,
  requireActiveOwnerSession,
  type OwnerSessionContext,
} from './ownerSessionContext.ts';

let multiSetFault: ((index: number) => void) | null = null;
let updateItemsFault: ((index: number) => void) | null = null;

export function setGuestMultiSetFaultForTests(next: ((index: number) => void) | null): void {
  multiSetFault = next;
}

export function setGuestUpdateItemsFaultForTests(next: ((index: number) => void) | null): void {
  updateItemsFault = next;
}

export class GuestKeyValueStorage implements KeyValueStorage {
  private readonly bound: OwnerSessionContext | null;

  /**
   * Bind the live session when one is active at construction.
   * Pass null to keep the reference unbound. An unbound reference refuses every call.
   */
  constructor(bound: OwnerSessionContext | null = liveOwnerSession()) {
    this.bound = bound;
  }

  private session(): OwnerSessionContext {
    if ((guestRestoreInProgress() || guestOwnerCloseAdmissionClosed()) && !guestOwnerCloseFlushActive()) {
      throw new SqlitePreviewError('sqlitepreview_restore_in_progress');
    }
    const context = this.bound;
    if (!context) throw new SqlitePreviewError('sqlitepreview_stale_session');
    assertOwnerSessionActive(context);
    return context;
  }

  private turn(): { context: OwnerSessionContext; generation: number } {
    const generation = guestCloseGeneration();
    return { context: this.session(), generation };
  }

  async getItem(key: string): Promise<string | null> {
    const { context, generation } = this.turn();
    return withGuestDatabase(async (db) => {
      const row = await db.getFirst<{ value: string }>('SELECT value FROM kv_docs WHERE key = ?', [key]);
      return row?.value ?? null;
    }, context, generation);
  }

  async setItem(key: string, value: string): Promise<void> {
    await this.updateItem(key, () => value);
  }

  async removeItem(key: string): Promise<void> {
    await this.updateItem(key, () => null);
  }

  async updateItem(key: string, update: (current: string | null) => string | null): Promise<void> {
    const { context, generation } = this.turn();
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
        const reread = await tx.getFirst<{ value: string }>('SELECT value FROM kv_docs WHERE key = ?', [key]);
        if ((reread?.value ?? null) !== next) throw new Error('sqlitepreview_document_unreadable');
      });
    }, context, generation);
  }

  async updateItems(
    keys: readonly string[],
    update: (current: Readonly<Record<string, string | null>>) => Record<string, string | null>,
  ): Promise<void> {
    const { context, generation } = this.turn();
    await withGuestDatabase(async (db) => {
      await db.withTransaction(async (tx) => {
        const current: Record<string, string | null> = {};
        for (const key of keys) {
          const row = await tx.getFirst<{ value: string }>('SELECT value FROM kv_docs WHERE key = ?', [key]);
          current[key] = row?.value ?? null;
        }
        const next = update(current);
        for (const [index, key] of keys.entries()) {
          updateItemsFault?.(index);
          const value = next[key] ?? null;
          if (value === null) await tx.run('DELETE FROM kv_docs WHERE key = ?', [key]);
          else {
            await tx.run(
              `INSERT INTO kv_docs (key, value) VALUES (?, ?)
               ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
              [key, value],
            );
          }
          const reread = await tx.getFirst<{ value: string }>('SELECT value FROM kv_docs WHERE key = ?', [key]);
          if ((reread?.value ?? null) !== value) throw new Error('sqlitepreview_document_unreadable');
        }
      });
    }, context, generation);
  }

  async multiSet(pairs: readonly [string, string][]): Promise<void> {
    const { context, generation } = this.turn();
    await withGuestDatabase(async (db) => {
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
    }, context, generation);
  }

  async multiRemove(keys: string[]): Promise<void> {
    const { context, generation } = this.turn();
    await withGuestDatabase(async (db) => {
      await db.withTransaction(async (tx) => {
        for (const key of keys) await tx.run('DELETE FROM kv_docs WHERE key = ?', [key]);
      });
    }, context, generation);
  }

  async getAllKeys(): Promise<readonly string[]> {
    const { context, generation } = this.turn();
    return withGuestDatabase(async (db) => {
      const rows = await db.getAll<{ key: string }>('SELECT key FROM kv_docs ORDER BY key');
      return rows.map((row) => row.key);
    }, context, generation);
  }
}

/** Unbound entry. It never attaches itself to a later owner session. */
export const guestKeyValueStorage = new GuestKeyValueStorage(null);

/** Storage facade tied to the owner session that was live when the reference was taken. */
export function captureOwnerKeyValueStorage(
  context: OwnerSessionContext = requireActiveOwnerSession(),
): GuestKeyValueStorage {
  return new GuestKeyValueStorage(context);
}

export function bindOwnerKeyValueStorage(
  context: OwnerSessionContext = requireActiveOwnerSession(),
): GuestKeyValueStorage {
  return captureOwnerKeyValueStorage(context);
}
