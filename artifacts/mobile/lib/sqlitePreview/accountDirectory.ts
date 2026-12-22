/**
 * Local fictional accounts for SQLite Essai.
 * Credentials live in the session database. Business data lives in the owner file.
 * Production Supabase is not contacted. Sync stays closed.
 */
import type { OpeningsSqlDatabase } from '../openingsSqlite/OpeningsSqliteDatabase.ts';
import { hashAccountPassword, newAccountSalt } from './accountPassword.ts';
import { randomBackupHex } from './backupDigest.ts';
import { isAccountOwnerId, normalizeAccountEmail } from './ownerFiles.ts';

export type LocalAccount = {
  ownerId: string;
  email: string;
};

export async function ensureAccountDirectorySchema(db: OpeningsSqlDatabase): Promise<void> {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS local_accounts (
      owner_id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      salt TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS session_state (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      owner TEXT NOT NULL,
      space_id TEXT,
      database_name TEXT NOT NULL,
      epoch INTEGER NOT NULL,
      state TEXT NOT NULL,
      intent_from TEXT,
      intent_to TEXT,
      intent_phase TEXT
    );
  `);
}

export async function registerLocalAccount(
  db: OpeningsSqlDatabase,
  email: string,
  password: string,
): Promise<LocalAccount> {
  const normalized = normalizeAccountEmail(email);
  if (!normalized.includes('@') || password.length < 8) throw new Error('sqlitepreview_account_invalid');
  const existing = await db.getFirst<{ owner_id: string }>('SELECT owner_id FROM local_accounts WHERE email = ?', [
    normalized,
  ]);
  if (existing) throw new Error('sqlitepreview_account_exists');
  const ownerId = `acct-${await randomBackupHex(6)}`;
  if (!isAccountOwnerId(ownerId)) throw new Error('sqlitepreview_owner_invalid');
  const salt = await newAccountSalt();
  const passwordHash = await hashAccountPassword(password, salt);
  await db.run(
    'INSERT INTO local_accounts (owner_id, email, salt, password_hash, created_at) VALUES (?, ?, ?, ?, ?)',
    [ownerId, normalized, salt, passwordHash, new Date().toISOString()],
  );
  return { ownerId, email: normalized };
}

export async function readLocalAccountEmail(
  db: OpeningsSqlDatabase,
  ownerId: string,
): Promise<string | null> {
  const row = await db.getFirst<{ email: string }>('SELECT email FROM local_accounts WHERE owner_id = ?', [ownerId]);
  return row?.email ?? null;
}

export async function authenticateLocalAccount(
  db: OpeningsSqlDatabase,
  email: string,
  password: string,
): Promise<LocalAccount> {
  const normalized = normalizeAccountEmail(email);
  const row = await db.getFirst<{ owner_id: string; salt: string; password_hash: string }>(
    'SELECT owner_id, salt, password_hash FROM local_accounts WHERE email = ?',
    [normalized],
  );
  if (!row) throw new Error('sqlitepreview_account_unknown');
  const hash = await hashAccountPassword(password, row.salt);
  if (hash !== row.password_hash) throw new Error('sqlitepreview_account_password');
  return { ownerId: row.owner_id, email: normalized };
}

export type SessionRow = {
  owner: string;
  spaceId: string | null;
  databaseName: string;
  epoch: number;
  state: 'open' | 'transitioning';
  intentFrom: string | null;
  intentTo: string | null;
  intentPhase: string | null;
};

export async function readSessionRow(db: OpeningsSqlDatabase): Promise<SessionRow | null> {
  const row = await db.getFirst<{
    owner: string;
    space_id: string | null;
    database_name: string;
    epoch: number;
    state: string;
    intent_from: string | null;
    intent_to: string | null;
    intent_phase: string | null;
  }>('SELECT owner, space_id, database_name, epoch, state, intent_from, intent_to, intent_phase FROM session_state WHERE id = 1');
  if (!row) return null;
  if (row.state !== 'open' && row.state !== 'transitioning') throw new Error('sqlitepreview_session_unknown');
  return {
    owner: row.owner,
    spaceId: row.space_id,
    databaseName: row.database_name,
    epoch: row.epoch,
    state: row.state,
    intentFrom: row.intent_from,
    intentTo: row.intent_to,
    intentPhase: row.intent_phase,
  };
}

export async function writeSessionRow(db: OpeningsSqlDatabase, row: SessionRow): Promise<void> {
  const current = await readSessionRow(db);
  if (current && row.epoch < current.epoch) throw new Error('sqlitepreview_epoch_decreased');
  await db.run(
    `INSERT INTO session_state (id, owner, space_id, database_name, epoch, state, intent_from, intent_to, intent_phase)
     VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       owner = excluded.owner,
       space_id = excluded.space_id,
       database_name = excluded.database_name,
       epoch = excluded.epoch,
       state = excluded.state,
       intent_from = excluded.intent_from,
       intent_to = excluded.intent_to,
       intent_phase = excluded.intent_phase`,
    [
      row.owner,
      row.spaceId,
      row.databaseName,
      row.epoch,
      row.state,
      row.intentFrom,
      row.intentTo,
      row.intentPhase,
    ],
  );
}
