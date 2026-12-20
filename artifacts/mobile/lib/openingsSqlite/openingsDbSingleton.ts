import type { OpeningsSqlDatabase } from './OpeningsSqliteDatabase.ts';
import { MemoryOpeningsSqlDatabase } from './MemoryOpeningsSqlDatabase.ts';
import { ensureOpeningsSchema } from './openingsCorpus.ts';

let shared: OpeningsSqlDatabase | null = null;
let ready: Promise<OpeningsSqlDatabase> | null = null;
let memoryOverride: OpeningsSqlDatabase | null = null;

function canUseExpoSqlite(): boolean {
  if (memoryOverride) return false;
  if (typeof process !== 'undefined' && process.env?.ANYCHESS_OPENINGS_SQLITE === 'memory') {
    return false;
  }
  // Expo/RN only — Node may polyfill `navigator` without product "ReactNative".
  return (
    typeof navigator !== 'undefined' &&
    (navigator as { product?: string }).product === 'ReactNative'
  );
}

export function setOpeningsSqliteForTests(db: OpeningsSqlDatabase | null): void {
  memoryOverride = db;
  shared = db;
  ready = db ? Promise.resolve(db) : null;
}

/** Keep one guest connection for historical repertoire and corpus reads. */
export function bindOpeningsSqliteDatabase(db: OpeningsSqlDatabase): void {
  memoryOverride = db;
  shared = db;
  ready = Promise.resolve(db);
}

export async function getOpeningsSqliteDb(): Promise<OpeningsSqlDatabase> {
  if (shared?.usable === false) {
    shared = null;
    ready = null;
  }
  if (shared) return shared;
  if (ready) return ready;
  ready = (async () => {
    let db: OpeningsSqlDatabase;
    if (memoryOverride) {
      db = memoryOverride;
    } else if (canUseExpoSqlite()) {
      const { isSqlitePreviewRuntime } = await import('../sqlitePreview/runtime.ts');
      if (isSqlitePreviewRuntime()) {
        const { openNativeSqlitePreviewDatabase } = await import('../sqlitePreview/nativeRuntime.ts');
        db = await openNativeSqlitePreviewDatabase();
      } else {
        // Native APK / Expo Go: never fall back to RAM — packaging must include expo-sqlite.
        const { ExpoOpeningsSqlDatabase } = await import('./ExpoOpeningsSqlDatabase.ts');
        db = await ExpoOpeningsSqlDatabase.open();
      }
    } else {
      db = new MemoryOpeningsSqlDatabase();
    }
    try {
      await ensureOpeningsSchema(db);
    } catch (error) {
      await db.close().catch(() => {});
      throw error;
    }
    shared = db;
    return db;
  })().catch(error => {
    ready = null;
    throw error;
  });
  return ready;
}

export async function resetOpeningsSqliteSingletonForTests(): Promise<void> {
  if (shared) {
    try {
      await shared.close();
    } catch {
      /* ignore */
    }
  }
  shared = null;
  ready = null;
  memoryOverride = null;
}

export function openedCorpus(): OpeningsSqlDatabase | null {
  return shared?.usable === false ? null : shared;
}
