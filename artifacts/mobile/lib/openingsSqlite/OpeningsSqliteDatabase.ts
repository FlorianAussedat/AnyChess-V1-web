/**
 * Thin async SQL surface used by openings corpus storage.
 * Memory backend powers Node tests; Expo backend uses expo-sqlite on device.
 */
export type SqlValue = string | number | null;

/** Native close fidelity — used by Storage Lab connection registry (vc11). */
export type NativeCloseState = 'open' | 'closed' | 'unknown';

export type OpeningsSqlDatabase = {
  readonly usable?: boolean;
  /** When present: whether a successful native close already completed. */
  readonly nativeCloseState?: NativeCloseState;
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
