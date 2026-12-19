/**
 * Explicit Preview SQLite activation switches.
 *
 * Compile-time defaults stay OFF. While they stay OFF, a device-local record
 * cannot arm SQLite. A later GO can restore post-install arming.
 * Never Stable. Never a public EXPO_PUBLIC_* toggle. Never cloud-synced.
 */
import type { KeyValueStorage } from '../../storage/KeyValueStorage.ts';

export const PREVIEW_LIBRARY_SQLITE_MIGRATE: boolean = false;
export const PREVIEW_LIBRARY_SQLITE_SYNC: boolean = false;

/** Device-local only — not listed in SYNCABLE_STORAGE_KEYS. */
export const PREVIEW_SQLITE_ACTIVATION_KEY = 'anychess.preview.sqlite.activation.v1';

export type PreviewSqliteActivationRecord = {
  migrate: boolean;
  sync: boolean;
  armedAt: string | null;
};

let migrateOverride: boolean | null = null;
let syncOverride: boolean | null = null;
let runtimeArmed: PreviewSqliteActivationRecord = {
  migrate: false,
  sync: false,
  armedAt: null,
};

/** Test-only overrides. Production builds keep the constants above. */
export function __setPreviewLibrarySqliteMigrateForTests(value: boolean | null): void {
  migrateOverride = value;
}

export function __setPreviewLibrarySqliteSyncForTests(value: boolean | null): void {
  syncOverride = value;
}

export function __resetPreviewLibrarySqliteRuntimeForTests(): void {
  runtimeArmed = { migrate: false, sync: false, armedAt: null };
}

export function isPreviewAppClient(): boolean {
  const client = String(process.env.EXPO_PUBLIC_APP_CLIENT ?? '')
    .trim()
    .toLowerCase();
  return client === 'preview';
}

function parseActivationRecord(raw: string | null): PreviewSqliteActivationRecord {
  if (!raw) return { migrate: false, sync: false, armedAt: null };
  try {
    const parsed = JSON.parse(raw) as Partial<PreviewSqliteActivationRecord>;
    return {
      migrate: parsed.migrate === true,
      sync: parsed.sync === true,
      armedAt: typeof parsed.armedAt === 'string' ? parsed.armedAt : null,
    };
  } catch {
    return { migrate: false, sync: false, armedAt: null };
  }
}

/** Load the device-local arming record. Missing / corrupt / non-Preview → OFF. */
export async function loadPreviewLibrarySqliteActivation(
  kv: KeyValueStorage,
): Promise<PreviewSqliteActivationRecord> {
  if (!isPreviewAppClient()) {
    runtimeArmed = { migrate: false, sync: false, armedAt: null };
    return runtimeArmed;
  }
  // Compile-time flags stay OFF for this chantier. A stored record cannot arm SQLite.
  if (PREVIEW_LIBRARY_SQLITE_MIGRATE !== true && PREVIEW_LIBRARY_SQLITE_SYNC !== true) {
    runtimeArmed = { migrate: false, sync: false, armedAt: null };
    return runtimeArmed;
  }
  runtimeArmed = parseActivationRecord(await kv.getItem(PREVIEW_SQLITE_ACTIVATION_KEY));
  return runtimeArmed;
}

export function previewLibrarySqliteActivationSnapshot(): PreviewSqliteActivationRecord {
  return { ...runtimeArmed };
}

/**
 * Arm or disarm Preview SQLite on this device. Requires a later restart so
 * startup reloads the record before inspect / migrate.
 */
export async function setPreviewLibrarySqliteActivation(
  kv: KeyValueStorage,
  next: { migrate: boolean; sync: boolean },
  now = new Date(),
): Promise<PreviewSqliteActivationRecord> {
  if (!isPreviewAppClient()) {
    throw new Error('preview_sqlite_activation_refused');
  }
  if (
    (next.migrate === true || next.sync === true) &&
    PREVIEW_LIBRARY_SQLITE_MIGRATE !== true &&
    PREVIEW_LIBRARY_SQLITE_SYNC !== true
  ) {
    throw new Error('preview_sqlite_activation_refused');
  }
  const record: PreviewSqliteActivationRecord = {
    migrate: next.migrate === true,
    sync: next.sync === true,
    armedAt: next.migrate || next.sync ? now.toISOString() : null,
  };
  if (!record.migrate && !record.sync) {
    await kv.removeItem(PREVIEW_SQLITE_ACTIVATION_KEY);
  } else {
    await kv.setItem(PREVIEW_SQLITE_ACTIVATION_KEY, JSON.stringify(record));
  }
  runtimeArmed = record;
  return record;
}

/** True only when the reviewed migrate flag, runtime arm, or test override is on. */
export function isPreviewLibrarySqliteMigrateEnabled(): boolean {
  if (!isPreviewAppClient()) return false;
  if (migrateOverride != null) return migrateOverride === true;
  return PREVIEW_LIBRARY_SQLITE_MIGRATE === true || runtimeArmed.migrate === true;
}

/** True when paginated SQLite library sync may run (Preview flag, runtime arm, or test override). */
export function isPreviewLibrarySqliteSyncEnabled(): boolean {
  if (syncOverride === true) return true;
  const on = syncOverride ?? (PREVIEW_LIBRARY_SQLITE_SYNC || runtimeArmed.sync);
  return on === true && isPreviewAppClient();
}
