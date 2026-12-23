/**
 * Real SQLite backend for Node tests (node:sqlite DatabaseSync).
 * Mirrors Expo: private write queue, BEGIN IMMEDIATE, rollback on failure.
 */
import { DatabaseSync } from 'node:sqlite';
import type {
  NativeCloseState,
  OpeningsSqlDatabase,
  SqlValue,
} from './OpeningsSqliteDatabase.ts';

export class NodeOpeningsSqlDatabase implements OpeningsSqlDatabase {
  private readonly db: DatabaseSync;
  private depth = 0;
  private valid = true;
  private closeState: NativeCloseState = 'open';
  private rollbackOnly = false;
  private tail: Promise<void> = Promise.resolve();

  private constructor(db: DatabaseSync) {
    this.db = db;
  }

  static open(filename = ':memory:'): NodeOpeningsSqlDatabase {
    const db = new DatabaseSync(filename);
    db.exec('PRAGMA foreign_keys = ON');
    const fk = db.prepare('PRAGMA foreign_keys').get() as { foreign_keys?: number } | undefined;
    if (fk?.foreign_keys !== 1) {
      db.close();
      throw new Error('sqlite_foreign_keys');
    }
    return new NodeOpeningsSqlDatabase(db);
  }

  get usable(): boolean {
    return this.valid && this.closeState !== 'closed';
  }

  get nativeCloseState(): NativeCloseState {
    return this.closeState;
  }

  private schedule<T>(operation: () => Promise<T>): Promise<T> {
    const checked = async () => {
      if (!this.valid) throw new Error('sqlite_handle_expired');
      const result = await operation();
      if (!this.valid) throw new Error('sqlite_handle_expired');
      return result;
    };
    if (this.depth > 0) return checked();
    const next = this.tail.then(checked, checked);
    this.tail = next.then(
      () => {},
      () => {},
    );
    return next;
  }

  exec(sql: string): Promise<void> {
    return this.schedule(async () => {
      this.db.exec(sql);
    });
  }

  run(sql: string, params: readonly SqlValue[] = []): Promise<void> {
    return this.schedule(async () => {
      this.db.prepare(sql).run(...params);
    });
  }

  getFirst<T extends Record<string, SqlValue>>(
    sql: string,
    params: readonly SqlValue[] = [],
  ): Promise<T | null> {
    return this.schedule(async () => {
      const row = this.db.prepare(sql).get(...params) as T | undefined;
      return row ?? null;
    });
  }

  getAll<T extends Record<string, SqlValue>>(
    sql: string,
    params: readonly SqlValue[] = [],
  ): Promise<T[]> {
    return this.schedule(async () => {
      return this.db.prepare(sql).all(...params) as T[];
    });
  }

  withTransaction<T>(fn: (tx: OpeningsSqlDatabase) => Promise<T>): Promise<T> {
    return this.schedule(async () => {
      if (this.depth === 0) {
        this.db.exec('BEGIN IMMEDIATE');
        this.rollbackOnly = false;
      }
      this.depth += 1;
      try {
        const result = await fn(this);
        this.depth -= 1;
        if (this.depth === 0) {
          if (this.rollbackOnly) {
            this.db.exec('ROLLBACK');
            throw new Error('sqlite_rollback_only');
          }
          this.db.exec('COMMIT');
        }
        return result;
      } catch (error) {
        this.depth -= 1;
        if (this.depth === 0) {
          try {
            this.db.exec('ROLLBACK');
          } catch {
            this.valid = false;
          }
          this.rollbackOnly = false;
        } else {
          this.rollbackOnly = true;
        }
        throw error;
      }
    });
  }

  async close(): Promise<void> {
    if (this.closeState === 'closed') return;
    try {
      this.valid = false;
      this.db.close();
      this.closeState = 'closed';
    } catch (error) {
      this.valid = false;
      const msg = error instanceof Error ? error.message : String(error);
      if (/already been closed|database is not open|closed/i.test(msg)) {
        this.closeState = 'closed';
        return;
      }
      this.closeState = 'unknown';
      throw error;
    }
  }
}
