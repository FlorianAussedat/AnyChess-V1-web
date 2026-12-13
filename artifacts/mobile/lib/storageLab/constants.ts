/** Independent Android package — never shares storage with app / preview / dev. */
export const STORAGE_LAB_PACKAGE = 'com.anychess.storagelab';
export const STORAGE_LAB_CLIENT = 'storagelab';
export const STORAGE_LAB_VARIANT = 'storagelab';
/** Dedicated SQLite file inside the Storage Lab sandbox only. */
export const STORAGE_LAB_DB_NAME = 'anychess_storage_lab_v1.db';
export const STORAGE_LAB_FIXTURE_KEY = 'fixture.02c';
export const STORAGE_LAB_FIXTURE_VALUE = 'isolated';

export const LIBRARY_SIZES = [0, 100, 1000, 10000, 50000] as const;
export type LibrarySize = (typeof LIBRARY_SIZES)[number];

export type ScenarioStatus = 'passed' | 'failed' | 'skipped' | 'not_run' | 'needs_manual';
