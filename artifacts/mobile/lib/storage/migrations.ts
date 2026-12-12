import type { StorageMigration } from './schemaVersion.ts';

// Historical 1 → 2 was a reset, never a data conversion. No automatic
// transition is safe for an existing installation without a verified copy.
export const STORAGE_MIGRATIONS: readonly StorageMigration[] = [];
