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
  // Node unit tests / non-RN runtimes.
  if (typeof navigator === 'undefined') return false;
  if (typeof navigator !== 'undefined' && (navigator as { product?: string }).product === 'Node') {
    return false;
  }
  return true;
}

export function setOpeningsSqliteForTests(db: OpeningsSqlDatabase | null): void {
  memoryOverride = db;
  shared = db;
  ready = db ? Promise.resolve(db) : null;
}

export async function getOpeningsSqliteDb(): Promise<OpeningsSqlDatabase> {
  if (shared) return shared;
  if (ready) return ready;
  ready = (async () => {
    let db: OpeningsSqlDatabase;
    if (memoryOverride) {
      db = memoryOverride;
    } else if (canUseExpoSqlite()) {
      try {
        const { ExpoOpeningsSqlDatabase } = await import('./ExpoOpeningsSqlDatabase.ts');
        db = await ExpoOpeningsSqlDatabase.open();
      } catch {
        db = new MemoryOpeningsSqlDatabase();
      }
    } else {
      db = new MemoryOpeningsSqlDatabase();
    }
    await ensureOpeningsSchema(db);
    shared = db;
    return db;
  })();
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
