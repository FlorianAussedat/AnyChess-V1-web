/**
 * Paginated SQLite game-library sync protocol (Lot 06).
 *
 * Local checkpoints live in the openings corpus SQLite. Remotes are injected
 * (Memory for tests / future server). Production Supabase schema is untouched.
 */
import type { OpeningsSqlDatabase as Db } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { sha256Hex } from './fingerprints.ts';
import { requireProof as check } from './historicalLibrary.ts';

export const LIBRARY_SYNC_PAGE = 50;

export type LibrarySyncEntityKind = 'game' | 'folder' | 'deleted';

export type LibrarySyncEvent = {
  kind: LibrarySyncEntityKind;
  id: string;
  revision: number;
  digest: string;
  payload: string;
};

export type LibrarySyncRemote = {
  push(generation: number, events: readonly LibrarySyncEvent[]): Promise<void>;
  pull(
    generation: number,
    after: string,
  ): Promise<{ cursor: string; events: readonly LibrarySyncEvent[]; more: boolean }>;
};

export type LibrarySyncCheckpoint = {
  uploadedCursor: string;
  receivedCursor: string;
};

function validCursor(cursor: unknown): cursor is string {
  return typeof cursor === 'string' && /^(0|[1-9][0-9]{0,18})$/.test(cursor);
}

function advances(after: string, cursor: string) {
  return cursor.length > after.length || (cursor.length === after.length && cursor > after);
}

export async function ensureLibrarySyncSchema(db: Db): Promise<void> {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS library_sync_checkpoint (
      owner_id TEXT NOT NULL,
      generation INTEGER NOT NULL,
      uploaded_cursor TEXT NOT NULL,
      received_cursor TEXT NOT NULL,
      PRIMARY KEY (owner_id, generation)
    );
    CREATE TABLE IF NOT EXISTS library_sync_received (
      owner_id TEXT NOT NULL,
      generation INTEGER NOT NULL,
      entity_kind TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      revision INTEGER NOT NULL,
      digest TEXT NOT NULL,
      PRIMARY KEY (owner_id, generation, entity_kind, entity_id)
    );
    CREATE TABLE IF NOT EXISTS library_sync_conflicts (
      owner_id TEXT NOT NULL,
      generation INTEGER NOT NULL,
      entity_kind TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      local_digest TEXT NOT NULL,
      remote_digest TEXT NOT NULL,
      PRIMARY KEY (owner_id, generation, entity_kind, entity_id)
    );
    CREATE TABLE IF NOT EXISTS library_sync_outbox (
      owner_id TEXT NOT NULL,
      generation INTEGER NOT NULL,
      seq INTEGER NOT NULL,
      entity_kind TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      revision INTEGER NOT NULL,
      digest TEXT NOT NULL,
      payload TEXT NOT NULL,
      PRIMARY KEY (owner_id, generation, seq)
    );
  `);
}

export async function loadLibrarySyncCheckpoint(
  db: Db,
  owner: string,
  generation: number,
): Promise<LibrarySyncCheckpoint> {
  const row = await db.getFirst<{ uploaded_cursor: string; received_cursor: string }>(
    `SELECT uploaded_cursor, received_cursor FROM library_sync_checkpoint
     WHERE owner_id=? AND generation=?`,
    [owner, generation],
  );
  return {
    uploadedCursor: row?.uploaded_cursor ?? '0',
    receivedCursor: row?.received_cursor ?? '0',
  };
}

async function saveCheckpoint(
  db: Db,
  owner: string,
  generation: number,
  checkpoint: LibrarySyncCheckpoint,
): Promise<void> {
  await db.run(
    `INSERT INTO library_sync_checkpoint(owner_id, generation, uploaded_cursor, received_cursor)
     VALUES(?,?,?,?)
     ON CONFLICT(owner_id, generation) DO UPDATE SET
       uploaded_cursor=excluded.uploaded_cursor,
       received_cursor=excluded.received_cursor`,
    [owner, generation, checkpoint.uploadedCursor, checkpoint.receivedCursor],
  );
}

/** Replace the outbox with a full ordered snapshot of local entities (test/product enqueue). */
export async function replaceLibrarySyncOutbox(
  db: Db,
  owner: string,
  generation: number,
  events: readonly LibrarySyncEvent[],
): Promise<void> {
  await db.withTransaction(async (tx) => {
    await tx.run(`DELETE FROM library_sync_outbox WHERE owner_id=? AND generation=?`, [
      owner,
      generation,
    ]);
    let seq = 1;
    for (const event of events) {
      await tx.run(
        `INSERT INTO library_sync_outbox
         (owner_id, generation, seq, entity_kind, entity_id, revision, digest, payload)
         VALUES(?,?,?,?,?,?,?,?)`,
        [
          owner,
          generation,
          seq++,
          event.kind,
          event.id,
          event.revision,
          event.digest,
          event.payload,
        ],
      );
    }
    await tx.run(
      `INSERT INTO library_sync_checkpoint(owner_id, generation, uploaded_cursor, received_cursor)
       VALUES(?,?, '0', COALESCE(
         (SELECT received_cursor FROM library_sync_checkpoint WHERE owner_id=? AND generation=?),
         '0'))
       ON CONFLICT(owner_id, generation) DO UPDATE SET uploaded_cursor='0'`,
      [owner, generation, owner, generation],
    );
  });
}

export async function readLibrarySyncUploadPage(
  db: Db,
  owner: string,
  generation: number,
  afterSeq: string,
  limit = LIBRARY_SYNC_PAGE,
): Promise<{ events: LibrarySyncEvent[]; through: string; more: boolean }> {
  const after = Number(afterSeq);
  check(Number.isSafeInteger(after) && after >= 0, 'invalid_library_sync_cursor');
  const rows = await db.getAll<{
    seq: number;
    entity_kind: LibrarySyncEntityKind;
    entity_id: string;
    revision: number;
    digest: string;
    payload: string;
  }>(
    `SELECT seq, entity_kind, entity_id, revision, digest, payload
     FROM library_sync_outbox
     WHERE owner_id=? AND generation=? AND seq>?
     ORDER BY seq ASC LIMIT ?`,
    [owner, generation, after, limit + 1],
  );
  const page = rows.slice(0, limit);
  const events = page.map((row) => ({
    kind: row.entity_kind,
    id: row.entity_id,
    revision: row.revision,
    digest: row.digest,
    payload: row.payload,
  }));
  const through = page.length ? String(page[page.length - 1]!.seq) : afterSeq;
  return { events, through, more: rows.length > limit };
}

export async function acknowledgeLibrarySyncUpload(
  db: Db,
  owner: string,
  generation: number,
  through: string,
): Promise<void> {
  const checkpoint = await loadLibrarySyncCheckpoint(db, owner, generation);
  check(validCursor(through) && advances(checkpoint.uploadedCursor, through), 'invalid_library_sync_cursor');
  await saveCheckpoint(db, owner, generation, {
    uploadedCursor: through,
    receivedCursor: checkpoint.receivedCursor,
  });
}

export async function mergeLibrarySyncEvents(
  db: Db,
  owner: string,
  generation: number,
  events: readonly LibrarySyncEvent[],
  expectedCursor: string,
  nextCursor: string,
): Promise<{ applied: number; duplicates: number; conflicts: number }> {
  check(validCursor(nextCursor), 'invalid_library_sync_cursor');
  return db.withTransaction(async (tx) => {
    const current = await tx.getFirst<{ received_cursor: string }>(
      `SELECT received_cursor FROM library_sync_checkpoint WHERE owner_id=? AND generation=?`,
      [owner, generation],
    );
    const received = current?.received_cursor ?? '0';
    check(received === expectedCursor, 'library_sync_cursor_conflict');
    let applied = 0;
    let duplicates = 0;
    let conflicts = 0;
    for (const event of events) {
      const prior = await tx.getFirst<{ revision: number; digest: string }>(
        `SELECT revision, digest FROM library_sync_received
         WHERE owner_id=? AND generation=? AND entity_kind=? AND entity_id=?`,
        [owner, generation, event.kind, event.id],
      );
      if (prior) {
        if (prior.digest === event.digest && prior.revision === event.revision) {
          duplicates += 1;
          continue;
        }
        if (prior.revision > event.revision) {
          duplicates += 1;
          continue;
        }
        if (prior.revision === event.revision && prior.digest !== event.digest) {
          conflicts += 1;
          await tx.run(
            `INSERT INTO library_sync_conflicts
             (owner_id, generation, entity_kind, entity_id, local_digest, remote_digest)
             VALUES(?,?,?,?,?,?)
             ON CONFLICT(owner_id, generation, entity_kind, entity_id) DO UPDATE SET
               local_digest=excluded.local_digest,
               remote_digest=excluded.remote_digest`,
            [owner, generation, event.kind, event.id, prior.digest, event.digest],
          );
          continue;
        }
      }
      await tx.run(
        `INSERT INTO library_sync_received
         (owner_id, generation, entity_kind, entity_id, revision, digest)
         VALUES(?,?,?,?,?,?)
         ON CONFLICT(owner_id, generation, entity_kind, entity_id) DO UPDATE SET
           revision=excluded.revision,
           digest=excluded.digest`,
        [owner, generation, event.kind, event.id, event.revision, event.digest],
      );
      applied += 1;
    }
    if (events.length) {
      check(advances(expectedCursor, nextCursor), 'invalid_library_sync_cursor');
    } else {
      check(nextCursor === expectedCursor, 'invalid_library_sync_cursor');
    }
    await tx.run(
      `INSERT INTO library_sync_checkpoint(owner_id, generation, uploaded_cursor, received_cursor)
       VALUES(?,?, COALESCE(
         (SELECT uploaded_cursor FROM library_sync_checkpoint WHERE owner_id=? AND generation=?),
         '0'), ?)
       ON CONFLICT(owner_id, generation) DO UPDATE SET received_cursor=excluded.received_cursor`,
      [owner, generation, owner, generation, nextCursor],
    );
    return { applied, duplicates, conflicts };
  });
}

export async function countLibrarySyncConflicts(
  db: Db,
  owner: string,
  generation: number,
): Promise<number> {
  return (
    (
      await db.getFirst<{ n: number }>(
        `SELECT COUNT(*) AS n FROM library_sync_conflicts WHERE owner_id=? AND generation=?`,
        [owner, generation],
      )
    )?.n ?? 0
  );
}

export async function eventDigest(payload: string): Promise<string> {
  return sha256Hex(payload);
}

/**
 * One bounded transfer pass. Caller owns session / Wi-Fi / generation binding.
 * Interrupt before acknowledge leaves the checkpoint unchanged (resume-safe).
 */
export async function transferLibraryJournal(input: {
  db: Db;
  owner: string;
  generation: number;
  remote: LibrarySyncRemote;
  assertCurrent: () => void | Promise<void>;
}): Promise<{ more: boolean; applied: number; duplicates: number; conflicts: number }> {
  const { db, owner, generation, remote, assertCurrent } = input;
  check(owner.trim().length > 0, 'invalid_library_sync_scope');
  check(Number.isSafeInteger(generation) && generation >= 0, 'invalid_library_sync_scope');
  await ensureLibrarySyncSchema(db);
  await assertCurrent();
  const checkpoint = await loadLibrarySyncCheckpoint(db, owner, generation);
  const upload = await readLibrarySyncUploadPage(db, owner, generation, checkpoint.uploadedCursor);
  await assertCurrent();
  if (upload.events.length) {
    await remote.push(generation, upload.events);
    await assertCurrent();
    await acknowledgeLibrarySyncUpload(db, owner, generation, upload.through);
  }
  await assertCurrent();
  const page = await remote.pull(generation, checkpoint.receivedCursor);
  await assertCurrent();
  check(
    page &&
      Array.isArray(page.events) &&
      typeof page.more === 'boolean' &&
      validCursor(page.cursor) &&
      (page.events.length
        ? advances(checkpoint.receivedCursor, page.cursor)
        : !page.more && page.cursor === checkpoint.receivedCursor),
    'invalid_library_sync_cursor',
  );
  const merged = await mergeLibrarySyncEvents(
    db,
    owner,
    generation,
    page.events,
    checkpoint.receivedCursor,
    page.cursor,
  );
  return { ...merged, more: page.more || upload.more };
}

/** In-memory remote for Node / Rehearsal tests — not production Supabase. */
export class MemoryLibrarySyncRemote implements LibrarySyncRemote {
  private readonly logs = new Map<number, LibrarySyncEvent[]>();
  private failPushAfter: number | null = null;
  private pushCount = 0;

  /** Test hook: fail the Nth push (1-based) to simulate offline/interrupt. */
  interruptPushAt(n: number): void {
    this.failPushAfter = n;
  }

  peek(generation: number): LibrarySyncEvent[] {
    return [...(this.logs.get(generation) ?? [])];
  }

  async push(generation: number, events: readonly LibrarySyncEvent[]): Promise<void> {
    this.pushCount += 1;
    if (this.failPushAfter != null && this.pushCount >= this.failPushAfter) {
      this.failPushAfter = null;
      throw Error('library_sync_offline');
    }
    const log = this.logs.get(generation) ?? [];
    for (const event of events) {
      const prior = log.find((row) => row.kind === event.kind && row.id === event.id);
      if (prior && prior.digest === event.digest && prior.revision === event.revision) continue;
      if (prior && prior.revision === event.revision && prior.digest !== event.digest) {
        throw Error('library_sync_conflict');
      }
      log.push({ ...event });
    }
    this.logs.set(generation, log);
  }

  async pull(generation: number, after: string) {
    const log = this.logs.get(generation) ?? [];
    const start = Number(after);
    check(Number.isSafeInteger(start) && start >= 0, 'invalid_library_sync_cursor');
    const slice = log.slice(start, start + LIBRARY_SYNC_PAGE);
    const cursor = String(start + slice.length);
    return {
      cursor,
      events: slice,
      more: start + slice.length < log.length,
    };
  }
}
