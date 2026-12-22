import {
  SQLITE_PREVIEW_ACCOUNT_DB_PREFIX,
  SQLITE_PREVIEW_DB_NAME,
  SQLITE_PREVIEW_OWNER,
} from './constants.ts';

const OWNER_ID = /^acct-[a-z0-9]{8,32}$/;

export function isAccountOwnerId(owner: string): boolean {
  return OWNER_ID.test(owner);
}

export function accountDatabaseName(owner: string): string {
  if (!isAccountOwnerId(owner)) throw new Error('sqlitepreview_owner_invalid');
  return `${SQLITE_PREVIEW_ACCOUNT_DB_PREFIX}${owner}.db`;
}

export function databaseNameForOwner(owner: string): string {
  if (owner === SQLITE_PREVIEW_OWNER) return SQLITE_PREVIEW_DB_NAME;
  return accountDatabaseName(owner);
}

export function normalizeAccountEmail(email: string): string {
  return email.trim().toLowerCase();
}
