/**
 * Device-level Supabase session. It lives in sqlitepreview-session.db so an
 * owner switch cannot hide or mix the signed-in account.
 * Tokens stay on the device. They are never written into a business file.
 */
import type { CloudSession } from '../cloud/types.ts';
import type { OpeningsSqlDatabase } from '../openingsSqlite/OpeningsSqliteDatabase.ts';
import { ensureAccountDirectorySchema } from './accountDirectory.ts';
import { SQLITE_PREVIEW_SESSION_DB_NAME } from './constants.ts';

type SessionDatabase = OpeningsSqlDatabase;

let memory: CloudSession | null | undefined;

export function setAuthSessionMemoryForTests(session: CloudSession | null | undefined): void {
  memory = session;
}

async function withSessionDb<T>(work: (db: SessionDatabase) => Promise<T>): Promise<T> {
  const { openNativeSqlitePreviewCoordinatorDatabase } = await import('./nativeRuntime.ts');
  const db = await openNativeSqlitePreviewCoordinatorDatabase(SQLITE_PREVIEW_SESSION_DB_NAME);
  try {
    await ensureAccountDirectorySchema(db);
    return await work(db);
  } finally {
    await db.close();
  }
}

export async function loadAuthSession(): Promise<CloudSession | null> {
  if (memory !== undefined) return memory;
  return withSessionDb(async (db) => {
    const row = await db.getFirst<{ payload: string }>('SELECT payload FROM auth_session WHERE id = 1');
    if (!row?.payload) return null;
    try {
      const parsed = JSON.parse(row.payload) as CloudSession;
      if (!parsed?.accessToken || !parsed.user?.id || typeof parsed.user.email !== 'string') return null;
      return parsed;
    } catch {
      return null;
    }
  });
}

export async function saveAuthSession(session: CloudSession | null): Promise<void> {
  if (memory !== undefined) {
    memory = session;
    return;
  }
  await withSessionDb(async (db) => {
    if (!session) {
      await db.run('DELETE FROM auth_session WHERE id = 1');
      return;
    }
    await db.run(
      `INSERT INTO auth_session (id, payload) VALUES (1, ?)
       ON CONFLICT(id) DO UPDATE SET payload = excluded.payload`,
      [JSON.stringify(session)],
    );
  });
}
