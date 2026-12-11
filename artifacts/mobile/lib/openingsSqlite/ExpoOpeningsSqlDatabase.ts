import type { OpeningsSqlDatabase, SqlValue } from './OpeningsSqliteDatabase.ts';
import { OPENINGS_DB_NAME } from './schema.ts';

type ExpoDb = {
  execAsync(source: string): Promise<void>;
  runAsync(source: string, params?: SQLiteBindParams): Promise<unknown>;
  getFirstAsync<T>(source: string, params?: SQLiteBindParams): Promise<T | null>;
  getAllAsync<T>(source: string, params?: SQLiteBindParams): Promise<T[]>;
  withExclusiveTransactionAsync(task: (txn: ExpoDb) => Promise<void>): Promise<void>;
  closeAsync(): Promise<void>;
};

type SQLiteBindParams = SqlValue[] | Record<string, SqlValue>;

/**
 * Native expo-sqlite adapter. Loaded lazily so Node unit tests never import the native module.
 *
 * Transactions must run against the `txn` handle from `withExclusiveTransactionAsync`.
 * Using the outer connection inside the callback is not transactional.
 */
export class ExpoOpeningsSqlDatabase implements OpeningsSqlDatabase {
  private db: ExpoDb;

  private constructor(db: ExpoDb) {
    this.db = db;
  }

  static async open(databaseName = OPENINGS_DB_NAME): Promise<ExpoOpeningsSqlDatabase> {
    const sqlite = await import('expo-sqlite');
    const db = (await sqlite.openDatabaseAsync(databaseName)) as unknown as ExpoDb;
    return new ExpoOpeningsSqlDatabase(db);
  }

  async exec(sql: string): Promise<void> {
    await this.db.execAsync(sql);
  }

  async run(sql: string, params: readonly SqlValue[] = []): Promise<void> {
    await this.db.runAsync(sql, [...params]);
  }

  async getFirst<T extends Record<string, SqlValue>>(
    sql: string,
    params: readonly SqlValue[] = [],
  ): Promise<T | null> {
    return (await this.db.getFirstAsync<T>(sql, [...params])) ?? null;
  }

  async getAll<T extends Record<string, SqlValue>>(
    sql: string,
    params: readonly SqlValue[] = [],
  ): Promise<T[]> {
    return (await this.db.getAllAsync<T>(sql, [...params])) ?? [];
  }

  async withTransaction<T>(fn: () => Promise<T>): Promise<T> {
    let result!: T;
    await this.db.withExclusiveTransactionAsync(async (txn) => {
      const outer = this.db;
      this.db = txn;
      try {
        result = await fn();
      } finally {
        this.db = outer;
      }
    });
    return result;
  }

  async close(): Promise<void> {
    await this.db.closeAsync();
  }
}
