/**
 * One SQLite business file per account owner.
 * The guest file stays sqlitepreview-guest.db. Account files never replace it.
 */
import type { OpeningsSqlDatabase } from '../openingsSqlite/OpeningsSqliteDatabase.ts';
import { ensureOpeningsSchema } from '../openingsSqlite/installOpeningsDdl.ts';
import { ensureGameLibrarySchema } from '../gameLibrary/sqlite/ensureGameLibrarySchema.ts';
import {
  GAME_LIBRARY_BACKEND_META_KEY,
  GAME_LIBRARY_BACKEND_SQLITE,
} from '../gameLibrary/sqlite/schema.ts';
import {
  SQLITE_PREVIEW_GENERATION,
  SQLITE_PREVIEW_META,
  SQLITE_PREVIEW_ORIGIN,
  SQLITE_PREVIEW_SCHEMA,
} from './constants.ts';
import { SqlitePreviewError } from './errors.ts';
import { assertSpaceRowsBelong, readNativeIdentity } from './schemaGuard.ts';
import { installSyncFoundation, resetSyncFoundationForNewOwner } from './sync/migrate.ts';
import type { GuestSpaceResult } from './guestSpace.ts';
import { isAccountOwnerId } from './ownerFiles.ts';

async function upsertMeta(db: OpeningsSqlDatabase, key: string, value: string): Promise<void> {
  await db.run(
    `INSERT INTO meta (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    [key, value],
  );
}

export async function createAccountSpace(
  db: OpeningsSqlDatabase,
  owner: string,
  spaceId: string,
): Promise<GuestSpaceResult> {
  if (!isAccountOwnerId(owner) || !spaceId) throw new SqlitePreviewError('sqlitepreview_owner_invalid');
  await db.withTransaction(async (tx) => {
    await ensureOpeningsSchema(tx);
    await ensureGameLibrarySchema(tx);
    await installSyncFoundation(tx);
    await upsertMeta(tx, SQLITE_PREVIEW_META.origin, SQLITE_PREVIEW_ORIGIN);
    await upsertMeta(tx, SQLITE_PREVIEW_META.spaceId, spaceId);
    await upsertMeta(tx, SQLITE_PREVIEW_META.owner, owner);
    await upsertMeta(tx, SQLITE_PREVIEW_META.generation, SQLITE_PREVIEW_GENERATION);
    await upsertMeta(tx, SQLITE_PREVIEW_META.schema, SQLITE_PREVIEW_SCHEMA);
    await upsertMeta(tx, GAME_LIBRARY_BACKEND_META_KEY, GAME_LIBRARY_BACKEND_SQLITE);
  });
  return openAccountSpace(db, owner);
}

export async function openAccountSpace(db: OpeningsSqlDatabase, owner: string): Promise<GuestSpaceResult> {
  const identity = await readNativeIdentity(db, owner);
  await assertSpaceRowsBelong(db, identity.spaceId);
  return {
    status: 'reopened',
    spaceId: identity.spaceId,
    owner: identity.owner,
    origin: identity.origin,
    generation: identity.generation,
    reason: null,
    empty: false,
  };
}

/** Copy guest rows into a new account file, then stamp the account owner. Guest file stays untouched. */
export async function adoptGuestDatabaseIntoAccount(
  accountDb: OpeningsSqlDatabase,
  owner: string,
): Promise<void> {
  const identity = await readNativeIdentity(accountDb, 'guest');
  await accountDb.withTransaction(async (tx) => {
    await tx.run('UPDATE meta SET value = ? WHERE key = ?', [owner, SQLITE_PREVIEW_META.owner]);
    await resetSyncFoundationForNewOwner(tx);
  });
  await readNativeIdentity(accountDb, owner);
  await assertSpaceRowsBelong(accountDb, identity.spaceId);
}
