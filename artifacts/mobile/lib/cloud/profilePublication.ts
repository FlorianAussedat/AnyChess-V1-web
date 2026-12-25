/**
 * Durable per-owner profile publication journal.
 * Requested, sent, confirmed, and pending field intents stay distinct.
 * A confirmation clears only the revision it actually sent.
 */
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import type { SharedProfilePatch } from './sharedProfile.ts';
import { PROFILE_PENDING_KEY } from './sharedProfile.ts';
import { isSqlitePreviewRuntime } from '../sqlitePreview/runtime.ts';
import { SQLITE_PREVIEW_SESSION_DB_NAME } from '../sqlitePreview/constants.ts';
import type { OpeningsSqlDatabase } from '../openingsSqlite/OpeningsSqliteDatabase.ts';

export const PROFILE_PUBLICATION_KEY = 'anychess.cloud.profilePublication.v1';

export type ProfileField = 'username' | 'mascotId' | 'hasAvatar' | 'avatarRemoved';

export type FieldIntent<T> = {
  revision: number;
  value: T;
};

export type ProfilePublication = {
  userId: string;
  revision: number;
  requested: SharedProfilePatch;
  sent: { revision: number; fields: SharedProfilePatch; fieldRevisions: Partial<Record<ProfileField, number>> } | null;
  confirmed: SharedProfilePatch;
  pending: {
    username?: FieldIntent<string | null>;
    mascotId?: FieldIntent<string | null>;
    hasAvatar?: FieldIntent<boolean>;
    avatarRemoved?: FieldIntent<boolean>;
  };
};

const FIELDS: ProfileField[] = ['username', 'mascotId', 'hasAvatar', 'avatarRemoved'];

type Journal = Record<string, ProfilePublication>;

let sessionDbForTests: OpeningsSqlDatabase | null = null;
let journalQueue: Promise<unknown> = Promise.resolve();

export function setProfilePublicationSessionForTests(db: OpeningsSqlDatabase | null): void {
  sessionDbForTests = db;
}

export function profilePublicationSessionForTests(): OpeningsSqlDatabase | null {
  return sessionDbForTests;
}

function emptyPublication(userId: string): ProfilePublication {
  return { userId, revision: 0, requested: {}, sent: null, confirmed: {}, pending: {} };
}

function enqueueJournal<T>(work: () => Promise<T>): Promise<T> {
  const run = journalQueue.then(work, work);
  journalQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function journalFrom(raw: string | null): Journal {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Journal;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function normalizePublication(userId: string, row: ProfilePublication | undefined): ProfilePublication {
  if (!row || row.userId !== userId) return emptyPublication(userId);
  return {
    userId,
    revision: typeof row.revision === 'number' ? row.revision : 0,
    requested: row.requested && typeof row.requested === 'object' ? row.requested : {},
    sent: row.sent ?? null,
    confirmed: row.confirmed && typeof row.confirmed === 'object' ? row.confirmed : {},
    pending: row.pending && typeof row.pending === 'object' ? row.pending : {},
  };
}

async function withSessionDb<T>(work: (db: OpeningsSqlDatabase) => Promise<T>): Promise<T> {
  if (sessionDbForTests) {
    const { ensureAccountDirectorySchema } = await import('../sqlitePreview/accountDirectory.ts');
    await ensureAccountDirectorySchema(sessionDbForTests);
    return work(sessionDbForTests);
  }
  const { openNativeSqlitePreviewCoordinatorDatabase } = await import('../sqlitePreview/nativeRuntime.ts');
  const { ensureAccountDirectorySchema } = await import('../sqlitePreview/accountDirectory.ts');
  const db = await openNativeSqlitePreviewCoordinatorDatabase(SQLITE_PREVIEW_SESSION_DB_NAME);
  try {
    await ensureAccountDirectorySchema(db);
    return await work(db);
  } finally {
    await db.close();
  }
}

function usesSessionJournal(): boolean {
  return Boolean(sessionDbForTests) || isSqlitePreviewRuntime();
}

async function readJournal(storage: KeyValueStorage): Promise<Journal> {
  if (!usesSessionJournal()) return journalFrom(await storage.getItem(PROFILE_PUBLICATION_KEY));
  return withSessionDb(async (db) => {
    const rows = await db.getAll<{ user_id: string; payload: string }>('SELECT user_id, payload FROM profile_publications');
    const journal: Journal = {};
    for (const row of rows) {
      try {
        journal[row.user_id] = JSON.parse(row.payload) as ProfilePublication;
      } catch {
        /* ignore an unreadable row; the next intent rewrites it */
      }
    }
    return journal;
  });
}

async function writePublication(storage: KeyValueStorage, publication: ProfilePublication): Promise<void> {
  if (!usesSessionJournal()) {
    const update = (raw: string | null) => JSON.stringify({ ...journalFrom(raw), [publication.userId]: publication });
    if (storage.updateItem) await storage.updateItem(PROFILE_PUBLICATION_KEY, update);
    else await storage.setItem(PROFILE_PUBLICATION_KEY, update(await storage.getItem(PROFILE_PUBLICATION_KEY)));
    return;
  }
  await withSessionDb((db) =>
    db.run(
      `INSERT INTO profile_publications (user_id, payload) VALUES (?, ?)
       ON CONFLICT(user_id) DO UPDATE SET payload = excluded.payload`,
      [publication.userId, JSON.stringify(publication)],
    ),
  );
}

async function readLegacyPending(storage: KeyValueStorage, userId: string): Promise<SharedProfilePatch | null> {
  const raw = await storage.getItem(PROFILE_PENDING_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const candidate =
      parsed && typeof parsed === 'object' && parsed.userId === userId
        ? parsed
        : parsed && typeof parsed === 'object'
          ? (parsed[userId] as Record<string, unknown> | undefined)
          : undefined;
    if (!candidate || candidate.userId !== userId) return null;
    const patch: SharedProfilePatch = {};
    if (typeof candidate.username === 'string' || candidate.username === null) patch.username = candidate.username;
    if (typeof candidate.mascotId === 'string' || candidate.mascotId === null) patch.mascotId = candidate.mascotId;
    if (typeof candidate.hasAvatar === 'boolean') patch.hasAvatar = candidate.hasAvatar;
    if (typeof candidate.avatarRemoved === 'boolean') patch.avatarRemoved = candidate.avatarRemoved;
    return Object.keys(patch).length ? patch : null;
  } catch {
    return null;
  }
}

async function clearLegacyPending(storage: KeyValueStorage, userId: string): Promise<void> {
  const update = (raw: string | null) => {
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as Record<string, { userId?: string }>;
      if (parsed && typeof parsed === 'object' && 'userId' in parsed) {
        return parsed.userId === userId ? null : raw;
      }
      delete parsed[userId];
      return Object.keys(parsed).length ? JSON.stringify(parsed) : null;
    } catch {
      return raw;
    }
  };
  if (storage.updateItem) await storage.updateItem(PROFILE_PENDING_KEY, update);
  else {
    const next = update(await storage.getItem(PROFILE_PENDING_KEY));
    if (next == null) await storage.removeItem(PROFILE_PENDING_KEY);
    else await storage.setItem(PROFILE_PENDING_KEY, next);
  }
}

async function readProfilePublicationUnlocked(storage: KeyValueStorage, userId: string): Promise<ProfilePublication> {
  const current = normalizePublication(userId, (await readJournal(storage))[userId]);
  if (hasPendingPublication(current)) return current;
  const legacy = await readLegacyPending(storage, userId);
  if (!legacy) return current;
  const migrated = applyIntent(current, legacy);
  await writePublication(storage, migrated);
  await clearLegacyPending(storage, userId);
  return migrated;
}

function applyIntent(current: ProfilePublication, patch: SharedProfilePatch): ProfilePublication {
  const revision = current.revision + 1;
  const next: ProfilePublication = {
    ...current,
    userId: current.userId,
    revision,
    requested: { ...current.requested, ...patch },
    pending: { ...current.pending },
  };
  if (patch.username !== undefined) next.pending.username = { revision, value: patch.username };
  if (patch.mascotId !== undefined) next.pending.mascotId = { revision, value: patch.mascotId };
  if (patch.hasAvatar !== undefined) next.pending.hasAvatar = { revision, value: patch.hasAvatar };
  if (patch.avatarRemoved !== undefined) next.pending.avatarRemoved = { revision, value: patch.avatarRemoved };
  return next;
}

export async function readProfilePublication(storage: KeyValueStorage, userId: string): Promise<ProfilePublication> {
  return enqueueJournal(() => readProfilePublicationUnlocked(storage, userId));
}

export function pendingPatch(publication: ProfilePublication): SharedProfilePatch {
  const patch: SharedProfilePatch = {};
  if (publication.pending.username) patch.username = publication.pending.username.value;
  if (publication.pending.mascotId) patch.mascotId = publication.pending.mascotId.value;
  if (publication.pending.hasAvatar) patch.hasAvatar = publication.pending.hasAvatar.value;
  if (publication.pending.avatarRemoved) patch.avatarRemoved = publication.pending.avatarRemoved.value;
  return patch;
}

export function hasPendingPublication(publication: ProfilePublication): boolean {
  return FIELDS.some((field) => publication.pending[field] != null);
}

export async function recordProfileIntent(
  storage: KeyValueStorage,
  userId: string,
  patch: SharedProfilePatch,
): Promise<ProfilePublication> {
  return enqueueJournal(async () => {
    const current = await readProfilePublicationUnlocked(storage, userId);
    const next = applyIntent(current, patch);
    await writePublication(storage, next);
    return next;
  });
}

function fieldOccupied(publication: ProfilePublication, field: ProfileField): boolean {
  return publication.pending[field] != null || publication.confirmed[field] !== undefined;
}

/** Record a signup draft only for fields that still have no explicit or confirmed intent. */
export async function recordSignupProfileIntent(
  storage: KeyValueStorage,
  userId: string,
  patch: SharedProfilePatch,
): Promise<ProfilePublication> {
  return enqueueJournal(async () => {
    const current = await readProfilePublicationUnlocked(storage, userId);
    const open: SharedProfilePatch = {};
    if (patch.username !== undefined && !fieldOccupied(current, 'username')) open.username = patch.username;
    if (patch.mascotId !== undefined && !fieldOccupied(current, 'mascotId')) open.mascotId = patch.mascotId;
    if (patch.hasAvatar !== undefined && !fieldOccupied(current, 'hasAvatar')) open.hasAvatar = patch.hasAvatar;
    if (patch.avatarRemoved !== undefined && !fieldOccupied(current, 'avatarRemoved')) open.avatarRemoved = patch.avatarRemoved;
    if (!Object.keys(open).length) return current;
    const next = applyIntent(current, open);
    await writePublication(storage, next);
    return next;
  });
}

export function signupFieldStillOpen(
  publication: ProfilePublication,
  field: ProfileField,
): boolean {
  return !fieldOccupied(publication, field);
}

export async function markProfilePublicationSent(
  storage: KeyValueStorage,
  userId: string,
  snapshot: ProfilePublication,
): Promise<void> {
  await enqueueJournal(async () => {
    const current = await readProfilePublicationUnlocked(storage, userId);
    const fieldRevisions: Partial<Record<ProfileField, number>> = {};
    for (const field of FIELDS) {
      const intent = snapshot.pending[field];
      if (intent) fieldRevisions[field] = intent.revision;
    }
    await writePublication(storage, {
      ...current,
      sent: { revision: snapshot.revision, fields: pendingPatch(snapshot), fieldRevisions },
    });
  });
}

export async function confirmProfilePublication(
  storage: KeyValueStorage,
  userId: string,
  sent: ProfilePublication,
): Promise<ProfilePublication> {
  return enqueueJournal(async () => {
    const current = await readProfilePublicationUnlocked(storage, userId);
    const pending = { ...current.pending };
    const confirmed = { ...current.confirmed };
    for (const field of FIELDS) {
      const sentIntent = sent.pending[field];
      const live = pending[field];
      if (!sentIntent || !live || live.revision !== sentIntent.revision) continue;
      (confirmed as Record<string, unknown>)[field] = sentIntent.value;
      delete pending[field];
    }
    const next = { ...current, pending, confirmed, sent: null };
    await writePublication(storage, next);
    return next;
  });
}

export async function clearProfilePublication(storage: KeyValueStorage, userId: string): Promise<void> {
  await enqueueJournal(async () => {
    if (!usesSessionJournal()) {
      const update = (raw: string | null) => {
        const journal = journalFrom(raw);
        delete journal[userId];
        return Object.keys(journal).length ? JSON.stringify(journal) : null;
      };
      if (storage.updateItem) await storage.updateItem(PROFILE_PUBLICATION_KEY, update);
      else {
        const next = update(await storage.getItem(PROFILE_PUBLICATION_KEY));
        if (next == null) await storage.removeItem(PROFILE_PUBLICATION_KEY);
        else await storage.setItem(PROFILE_PUBLICATION_KEY, next);
      }
    } else {
      await withSessionDb((db) => db.run('DELETE FROM profile_publications WHERE user_id = ?', [userId]));
    }
    await clearLegacyPending(storage, userId);
  });
}
