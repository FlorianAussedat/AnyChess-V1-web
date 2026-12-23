import type {
  NativeCloseState,
  OpeningsSqlDatabase,
  SqlValue,
} from './OpeningsSqliteDatabase.ts';
type ExpoDb = {
  execAsync(source: string): Promise<void>;
  runAsync(source: string, params?: SQLiteBindParams): Promise<unknown>;
  getFirstAsync<T>(source: string, params?: SQLiteBindParams): Promise<T | null>;
  getAllAsync<T>(source: string, params?: SQLiteBindParams): Promise<T[]>;
  closeAsync(): Promise<void>;
};

type SQLiteBindParams = SqlValue[] | Record<string, SqlValue>;

/**
 * One private connection. Only the callback receives the unqueued transaction handle.
 * Opening requires an explicit database name. Historical name redirection lives elsewhere.
 */
export class ExpoSqlDatabase implements OpeningsSqlDatabase {
  private tail = Promise.resolve();
  private valid = true;
  private rollbackOnly = false;
  private closeState: NativeCloseState = 'open';
  private readonly db: ExpoDb;
  readonly nativeDatabase: ExpoDb;
  private readonly scoped: boolean;
  /** Absolute native path when opened via expo-sqlite (null for scoped TX handles). */
  readonly nativeDatabasePath: string | null;

  private constructor(db: ExpoDb, scoped = false, nativeDatabasePath: string | null = null) {
    this.db = db;
    this.nativeDatabase = db;
    this.scoped = scoped;
    this.nativeDatabasePath = nativeDatabasePath;
  }

  static async openExplicit(databaseName: string) {
    if (!databaseName || databaseName === ':memory:') {
      throw new Error('sqlite_explicit_name_required');
    }
    const { loadNativeSqlitePreviewSqlite } = await import('../sqlitePreview/nativeExpo.ts');
    const sqlite = await loadNativeSqlitePreviewSqlite();
    const db = await sqlite.openDatabaseAsync(databaseName, { useNewConnection: true });
    const path = typeof db.databasePath === 'string' ? db.databasePath : null;
    return this.connect(db as unknown as ExpoDb, path);
  }

  static async connect(db: ExpoDb, nativeDatabasePath: string | null = null) {
    try {
      await db.execAsync('PRAGMA foreign_keys = ON');
      if (
        (await db.getFirstAsync<{ foreign_keys: number }>('PRAGMA foreign_keys'))?.foreign_keys !==
        1
      )
        throw new Error('sqlite_foreign_keys');
      return new ExpoSqlDatabase(db, false, nativeDatabasePath);
    } catch (error) {
      await db.closeAsync().catch(() => {});
      throw error;
    }
  }

  get usable() {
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
    if (this.scoped) return checked();
    const next = this.tail.then(checked);
    this.tail = next.then(
      () => {},
      () => {},
    );
    return next;
  }

  exec(sql: string) {
    return this.schedule(() => this.db.execAsync(sql));
  }

  run(sql: string, params: readonly SqlValue[] = []) {
    return this.schedule(async () => {
      await this.db.runAsync(sql, [...params]);
    });
  }

  getFirst<T extends Record<string, SqlValue>>(sql: string, params: readonly SqlValue[] = []) {
    return this.schedule(() => this.db.getFirstAsync<T>(sql, [...params]));
  }

  getAll<T extends Record<string, SqlValue>>(sql: string, params: readonly SqlValue[] = []) {
    return this.schedule(() => this.db.getAllAsync<T>(sql, [...params]));
  }

  withTransaction<T>(fn: (tx: OpeningsSqlDatabase) => Promise<T>): Promise<T> {
    // Nested work shares the outer commit. A caught inner failure must never
    // turn a half-applied projection into a successful outer transaction.
    if (this.scoped)
      return this.schedule(async () => {
        try {
          return await fn(this);
        } catch (error) {
          this.rollbackOnly = true;
          throw error;
        }
      });
    return this.schedule(async () => {
      await this.db.execAsync('BEGIN IMMEDIATE');
      const tx = new ExpoSqlDatabase(this.db, true, this.nativeDatabasePath);
      try {
        const result = await fn(tx);
        if (tx.rollbackOnly) throw new Error('sqlite_nested_rollback');
        tx.valid = false;
        await this.db.execAsync('COMMIT');
        return result;
      } catch (error) {
        tx.valid = false;
        try {
          await this.db.execAsync('ROLLBACK');
        } catch {
          this.valid = false;
          this.closeState = 'unknown';
          try {
            await this.db.closeAsync();
            this.closeState = 'closed';
          } catch {
            /* native close not guaranteed after failed rollback */
          }
        }
        throw error;
      }
    });
  }

  /**
   * SQLite Online Backup of this open connection. Runs on the same queue as
   * other statements, so a snapshot cannot start inside a transaction.
   */
  backupInto(dest: ExpoDb): Promise<void> {
    return this.schedule(async () => {
      const { loadNativeSqlitePreviewSqlite } = await import('../sqlitePreview/nativeExpo.ts');
      const sqlite = await loadNativeSqlitePreviewSqlite();
      if (!sqlite.backupDatabaseAsync) throw new Error('sqlitepreview_backup_online_unavailable');
      await sqlite.backupDatabaseAsync({
        sourceDatabase: this.db as never,
        destDatabase: dest as never,
      });
    });
  }

  /**
   * Idempotent when a prior close already succeeded (`nativeCloseState === 'closed'`).
   * Distinguishes successful native close from an invalidated handle whose close is unknown.
   */
  async close() {
    if (this.scoped) throw new Error('sqlite_scoped_close');
    if (this.closeState === 'closed') return;
    try {
      if (this.valid) {
        await this.schedule(() => this.db.closeAsync());
      } else {
        // Handle already unusable (e.g. coordinator closed via same object) — confirm native once.
        await this.db.closeAsync();
      }
      this.valid = false;
      this.closeState = 'closed';
    } catch (error) {
      this.valid = false;
      const msg = error instanceof Error ? error.message : String(error);
      // Expo / our wrapper: already-closed native handles surface as expired / closed.
      if (/sqlite_handle_expired|already closed|is closed|closed database/i.test(msg)) {
        this.closeState = 'closed';
        return;
      }
      this.closeState = 'unknown';
      throw error;
    }
  }
}
