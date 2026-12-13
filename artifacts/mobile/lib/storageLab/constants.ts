/** Independent Android package — never shares storage with app / preview / dev. */
export const STORAGE_LAB_PACKAGE = 'com.anychess.storagelab';
export const STORAGE_LAB_CLIENT = 'storagelab';
export const STORAGE_LAB_VARIANT = 'storagelab';
/** Dedicated SQLite file for forced-close / published migration (physical interrupt). */
export const STORAGE_LAB_DB_NAME = 'anychess_storage_lab_v1.db';
/** Separate file for automated matrix scenarios — never shares handles with forced-close. */
export const STORAGE_LAB_MATRIX_DB_NAME = 'anychess_storage_lab_matrix_v1.db';
/** Separate file for environment probe lifecycle checks. */
export const STORAGE_LAB_ENV_PROBE_DB_NAME = 'anychess_storage_lab_env_probe.db';
export const STORAGE_LAB_FIXTURE_KEY = 'fixture.02c';
export const STORAGE_LAB_FIXTURE_VALUE = 'isolated';

/** Exact selectable volumes — includes 5 000 for vc12 Pixel recipe (no silent remap). */
export const LIBRARY_SIZES = [0, 100, 1000, 5000, 10000, 50000] as const;
export type LibrarySize = (typeof LIBRARY_SIZES)[number];

/** Minimal Pixel recipe for instrumented vc12 — avoid 10k/50k until measured. */
export const VC12_PIXEL_RECIPE_SIZES = [1000, 5000] as const;

export type ScenarioStatus = 'passed' | 'failed' | 'skipped' | 'not_run' | 'needs_manual';
