/**
 * Session database for SQLite Preview and Dev.
 * Local fictional credentials stay here for retained tests.
 * The Supabase session payload also lives here, outside every business file.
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
      generation TEXT,
      database_name TEXT NOT NULL,
      epoch INTEGER NOT NULL,
      state TEXT NOT NULL,
      intent_from TEXT,
      intent_to TEXT,
      intent_phase TEXT
    );
    CREATE TABLE IF NOT EXISTS account_creations (
      email TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      adopt_guest INTEGER NOT NULL,
      phase TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS auth_session (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      payload TEXT NOT NULL
    );
  `);
  const columns = await db.getAll<{ name: string }>('PRAGMA table_info(session_state)');
  if (!columns.some((column) => column.name === 'generation')) {
    await db.exec('ALTER TABLE session_state ADD COLUMN generation TEXT');
  }
}

async function insertLocalAccount(
  db: OpeningsSqlDatabase,
  email: string,
  password: string,
  ownerId: string,
): Promise<LocalAccount> {
  const salt = await newAccountSalt();
  const passwordHash = await hashAccountPassword(password, salt);
  await db.run(
    'INSERT INTO local_accounts (owner_id, email, salt, password_hash, created_at) VALUES (?, ?, ?, ?, ?)',
    [ownerId, email, salt, passwordHash, new Date().toISOString()],
  );
  return { ownerId, email };
}

export async function registerLocalAccount(
  db: OpeningsSqlDatabase,
  email: string,
  password: string,
  reservedOwnerId?: string,
): Promise<LocalAccount> {
  const normalized = normalizeAccountEmail(email);
  if (!normalized.includes('@') || password.length < 8) throw new Error('sqlitepreview_account_invalid');
  const existing = await db.getFirst<{ owner_id: string }>('SELECT owner_id FROM local_accounts WHERE email = ?', [
    normalized,
  ]);
  if (existing) throw new Error('sqlitepreview_account_exists');
  const ownerId = reservedOwnerId ?? `acct-${await randomBackupHex(6)}`;
  if (!isAccountOwnerId(ownerId)) throw new Error('sqlitepreview_owner_invalid');
  return insertLocalAccount(db, normalized, password, ownerId);
}

/** Persist the creation intention and the account row in one transaction. */
export async function registerLocalAccountWithCreation(
  db: OpeningsSqlDatabase,
  email: string,
  password: string,
  adoptGuest: boolean,
  reservedOwnerId?: string,
): Promise<LocalAccount> {
  const normalized = normalizeAccountEmail(email);
  if (!normalized.includes('@') || password.length < 8) throw new Error('sqlitepreview_account_invalid');
  const ownerId = reservedOwnerId ?? `acct-${await randomBackupHex(6)}`;
  if (!isAccountOwnerId(ownerId)) throw new Error('sqlitepreview_owner_invalid');
  let account: LocalAccount | null = null;
  await db.withTransaction(async (tx) => {
    const existing = await tx.getFirst<{ owner_id: string }>('SELECT owner_id FROM local_accounts WHERE email = ?', [
      normalized,
    ]);
    if (existing) throw new Error('sqlitepreview_account_exists');
    account = await insertLocalAccount(tx, normalized, password, ownerId);
    await tx.run(
      `INSERT INTO account_creations (email, owner_id, adopt_guest, phase) VALUES (?, ?, ?, ?)
       ON CONFLICT(email) DO UPDATE SET
         owner_id = excluded.owner_id,
         adopt_guest = excluded.adopt_guest,
         phase = excluded.phase`,
      [normalized, ownerId, adoptGuest ? 1 : 0, 'started'],
    );
  });
  if (!account) throw new Error('sqlitepreview_account_invalid');
  return account;
}

export async function readLocalAccountEmail(
  db: OpeningsSqlDatabase,
  ownerId: string,
): Promise<string | null> {
  const row = await db.getFirst<{ email: string }>('SELECT email FROM local_accounts WHERE owner_id = ?', [ownerId]);
  return row?.email ?? null;
}

export async function findLocalAccountByEmail(
  db: OpeningsSqlDatabase,
  email: string,
): Promise<LocalAccount | null> {
  const normalized = normalizeAccountEmail(email);
  const row = await db.getFirst<{ owner_id: string; email: string }>(
    'SELECT owner_id, email FROM local_accounts WHERE email = ?',
    [normalized],
  );
  if (!row) return null;
  return { ownerId: row.owner_id, email: row.email };
}

export type AccountCreationRow = {
  email: string;
  ownerId: string;
  adoptGuest: boolean;
  phase: 'started' | 'filed' | 'done';
};

export async function readAccountCreation(
  db: OpeningsSqlDatabase,
  email: string,
): Promise<AccountCreationRow | null> {
  const normalized = normalizeAccountEmail(email);
  const row = await db.getFirst<{
    email: string;
    owner_id: string;
    adopt_guest: number;
    phase: string;
  }>('SELECT email, owner_id, adopt_guest, phase FROM account_creations WHERE email = ?', [normalized]);
  if (!row) return null;
  if (row.phase !== 'started' && row.phase !== 'filed' && row.phase !== 'done') {
    throw new Error('sqlitepreview_creation_unknown');
  }
  return {
    email: row.email,
    ownerId: row.owner_id,
    adoptGuest: row.adopt_guest === 1,
    phase: row.phase,
  };
}

export async function writeAccountCreation(db: OpeningsSqlDatabase, row: AccountCreationRow): Promise<void> {
  await db.run(
    `INSERT INTO account_creations (email, owner_id, adopt_guest, phase) VALUES (?, ?, ?, ?)
     ON CONFLICT(email) DO UPDATE SET
       owner_id = excluded.owner_id,
       adopt_guest = excluded.adopt_guest,
       phase = excluded.phase`,
    [row.email, row.ownerId, row.adoptGuest ? 1 : 0, row.phase],
  );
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
  generation: string | null;
  databaseName: string;
  epoch: number;
  state: 'open' | 'transitioning' | 'protected';
  intentFrom: string | null;
  intentTo: string | null;
  intentPhase: string | null;
};

export async function readSessionRow(db: OpeningsSqlDatabase): Promise<SessionRow | null> {
  const row = await db.getFirst<{
    owner: string;
    space_id: string | null;
    generation: string | null;
    database_name: string;
    epoch: number;
    state: string;
    intent_from: string | null;
    intent_to: string | null;
    intent_phase: string | null;
  }>('SELECT owner, space_id, generation, database_name, epoch, state, intent_from, intent_to, intent_phase FROM session_state WHERE id = 1');
  if (!row) return null;
  if (row.state !== 'open' && row.state !== 'transitioning' && row.state !== 'protected') {
    throw new Error('sqlitepreview_session_unknown');
  }
  return {
    owner: row.owner,
    spaceId: row.space_id,
    generation: row.generation,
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
    `INSERT INTO session_state (id, owner, space_id, generation, database_name, epoch, state, intent_from, intent_to, intent_phase)
     VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       owner = excluded.owner,
       space_id = excluded.space_id,
       generation = excluded.generation,
       database_name = excluded.database_name,
       epoch = excluded.epoch,
       state = excluded.state,
       intent_from = excluded.intent_from,
       intent_to = excluded.intent_to,
       intent_phase = excluded.intent_phase`,
    [
      row.owner,
      row.spaceId,
      row.generation,
      row.databaseName,
      row.epoch,
      row.state,
      row.intentFrom,
      row.intentTo,
      row.intentPhase,
    ],
  );
}
