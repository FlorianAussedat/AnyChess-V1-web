/**
 * Explicit Preview SQLite activation switches.
 *
 * Default OFF. Enabling either flag for a distributed Preview binary requires a
 * separate reviewed change and Florian's GO — same discipline as
 * ANDROID_PRODUCT_REHEARSAL. Never Stable. Never env-only without this constant.
 */
export const PREVIEW_LIBRARY_SQLITE_MIGRATE: boolean = false;
export const PREVIEW_LIBRARY_SQLITE_SYNC: boolean = false;

let migrateOverride: boolean | null = null;
let syncOverride: boolean | null = null;

/** Test-only overrides. Production builds keep the constants above. */
export function __setPreviewLibrarySqliteMigrateForTests(value: boolean | null): void {
  migrateOverride = value;
}

export function __setPreviewLibrarySqliteSyncForTests(value: boolean | null): void {
  syncOverride = value;
}

export function isPreviewAppClient(): boolean {
  const client = String(process.env.EXPO_PUBLIC_APP_CLIENT ?? '')
    .trim()
    .toLowerCase();
  return client === 'preview';
}

/** True only when the reviewed migrate flag (or test override) is on and client is Preview. */
export function isPreviewLibrarySqliteMigrateEnabled(): boolean {
  const on = migrateOverride ?? PREVIEW_LIBRARY_SQLITE_MIGRATE;
  return on === true && isPreviewAppClient();
}

/** True when paginated SQLite library sync may run (Preview flag or test override). */
export function isPreviewLibrarySqliteSyncEnabled(): boolean {
  const on = syncOverride ?? PREVIEW_LIBRARY_SQLITE_SYNC;
  if (syncOverride === true) return true;
  return on === true && isPreviewAppClient();
}
