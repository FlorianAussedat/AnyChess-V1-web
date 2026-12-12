/**
 * Thin async SQL surface used by openings corpus storage.
 * Memory backend powers Node tests; Expo backend uses expo-sqlite on device.
 */
export type SqlValue = string | number | null;

export type OpeningsSqlDatabase = {
  readonly usable?: boolean;
  exec(sql: string): Promise<void>;
  run(sql: string, params?: readonly SqlValue[]): Promise<void>;
  getFirst<T extends Record<string, SqlValue>>(
    sql: string,
    params?: readonly SqlValue[],
  ): Promise<T | null>;
  getAll<T extends Record<string, SqlValue>>(
    sql: string,
    params?: readonly SqlValue[],
  ): Promise<T[]>;
  withTransaction<T>(fn: (tx: OpeningsSqlDatabase) => Promise<T>): Promise<T>;
  close(): Promise<void>;
};
