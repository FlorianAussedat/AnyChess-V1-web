/**
 * Signup name and avatar survive an owner switch and a process restart.
 * The draft is keyed by the remote user id and never copied into guest business data.
 */
import type { SignupProfileDraft } from '../sqlitePreview/accountDirectory.ts';
import {
  clearSignupProfileDraft,
  readSignupProfileDraft,
  writeSignupProfileDraft,
} from '../sqlitePreview/accountDirectory.ts';
import { isSqlitePreviewRuntime } from '../sqlitePreview/runtime.ts';
import { SQLITE_PREVIEW_SESSION_DB_NAME } from '../sqlitePreview/constants.ts';
import { profilePublicationSessionForTests } from './profilePublication.ts';

const memory = new Map<string, SignupProfileDraft>();
let failNextDurableWrite = false;

export function resetSignupProfileStoreForTests(): void {
  memory.clear();
  failNextDurableWrite = false;
}

export function failNextDurableSignupWriteForTests(): void {
  failNextDurableWrite = true;
}

async function withSessionDb<T>(work: (db: import('../openingsSqlite/OpeningsSqliteDatabase.ts').OpeningsSqlDatabase) => Promise<T>): Promise<T> {
  const { ensureAccountDirectorySchema } = await import('../sqlitePreview/accountDirectory.ts');
  const testDb = profilePublicationSessionForTests();
  if (testDb) {
    await ensureAccountDirectorySchema(testDb);
    return work(testDb);
  }
  const { openNativeSqlitePreviewCoordinatorDatabase } = await import('../sqlitePreview/nativeRuntime.ts');
  const db = await openNativeSqlitePreviewCoordinatorDatabase(SQLITE_PREVIEW_SESSION_DB_NAME);
  try {
    await ensureAccountDirectorySchema(db);
    return await work(db);
  } finally {
    await db.close();
  }
}

function usesSessionDraft(): boolean {
  return Boolean(profilePublicationSessionForTests()) || isSqlitePreviewRuntime();
}

export async function saveDurableSignupProfile(draft: SignupProfileDraft): Promise<void> {
  if (failNextDurableWrite) {
    failNextDurableWrite = false;
    throw new Error('signup_profile_persist_failed');
  }
  if (usesSessionDraft()) {
    await withSessionDb((db) => writeSignupProfileDraft(db, draft));
  }
  memory.set(draft.userId, { ...draft, email: draft.email.toLowerCase() });
}

export async function loadDurableSignupProfile(userId: string): Promise<SignupProfileDraft | null> {
  const cached = memory.get(userId);
  if (cached) return cached;
  if (!usesSessionDraft()) return null;
  try {
    const draft = await withSessionDb((db) => readSignupProfileDraft(db, userId));
    if (draft) memory.set(userId, draft);
    return draft;
  } catch {
    return null;
  }
}

export async function clearDurableSignupProfile(userId: string): Promise<void> {
  memory.delete(userId);
  if (!usesSessionDraft()) return;
  try {
    await withSessionDb((db) => clearSignupProfileDraft(db, userId));
  } catch {
    // A leftover row is ignored unless the same identity signs in again.
  }
}
