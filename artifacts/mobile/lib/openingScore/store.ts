import { buildScoreAttachment, MAX_SCORE_ATTACHMENT_BYTES, MAX_SCORE_ATTACHMENT_EVENTS } from '../personalBackup/scoreAttachment';
import { utf8ByteLength } from '../personalBackup/integrity';
import { isScoreEvent } from './eventValidation';
import { documentPayloadsEqual } from '../cloud/documentEquality';
import {
  FIND_SCORE_EPISODE, INSERT_SCORE_EVENT, SCORE_SCHEMA, UPSERT_SCORE_RESULT,
} from './schema';
import { ExpoOpeningsSqlDatabase } from '../openingsSqlite/ExpoOpeningsSqlDatabase';
import type { OpeningsSqlDatabase } from '../openingsSqlite/OpeningsSqliteDatabase';
import { projectScores, type ScoreEvent, type ScoreSummary } from './score';
import { getActiveCloudEngine } from '../cloud/cloudStore';
import { liveOwnerSession } from '../sqlitePreview/ownerSessionContext.ts';
import { guestOwnerCloseAdmissionClosed } from '../sqlitePreview/guestAccess.ts';
import { isSqlitePreviewRuntime } from '../sqlitePreview/runtime.ts';
import { privateSessionStoresRequired } from '../sqlitePreview/privateStoreRegistry.ts';
import { gateStorageWrite } from '../storage/storageGates.ts';
import { resolveScoreDbFileName } from '../gameLibrary/sqlite/productRehearsalRuntime.ts';

type ScoreLineKey = { fileId: string; pathId: string };

type ScoreJournal = {
  database?: Promise<ExpoOpeningsSqlDatabase>;
  pending: Map<string, ScoreEvent>;
  /** Serializes opens, flushes, rebuilds and loads for one owner. */
  tail: Promise<void>;
};

const journals = new Map<string, ScoreJournal>();
const listeners = new Set<() => void>();

let sessionScoreOwner: string | null = null;

export function bindOpeningScoreSession(owner: string | null): void {
  const previous = sessionScoreOwner;
  sessionScoreOwner = owner;
  if (owner == null && previous) releaseOpeningScoreJournal(previous);
}

export function activeScoreOwner() {
  const session = liveOwnerSession();
  if (sessionScoreOwner && session?.lifecycle === 'active' && session.owner === sessionScoreOwner) {
    return sessionScoreOwner;
  }
  if (sessionScoreOwner || isSqlitePreviewRuntime() || session || privateSessionStoresRequired()) {
    throw new Error('sqlitepreview_stale_session');
  }
  return getActiveCloudEngine().getState().user?.id ?? 'guest';
}

function assertScoreOwner(owner: string): void {
  if (!isSqlitePreviewRuntime() && !sessionScoreOwner && !liveOwnerSession() && !privateSessionStoresRequired()) return;
  if (owner !== activeScoreOwner()) throw new Error('sqlitepreview_stale_session');
}

function journalFor(owner: string) {
  const existing = journals.get(owner);
  if (existing) return existing;
  const journal: ScoreJournal = { pending: new Map(), tail: Promise.resolve() };
  journals.set(owner, journal);
  return journal;
}

/** Drop the journal of an owner whose session has closed. */
export function releaseOpeningScoreJournal(owner: string): void {
  const journal = journals.get(owner);
  if (!journal) return;
  journals.delete(owner);
  void journal.tail.then(async () => {
    const pending = journal.database;
    journal.database = undefined;
    if (!pending) return;
    const db = await pending.catch(() => null);
    const close = db && typeof (db as { close?: unknown }).close === 'function'
      ? (db as { close: () => Promise<void> }).close.bind(db)
      : null;
    if (close) await close().catch(() => undefined);
  });
}

/** Test helper — drop every retained score journal. */
export function releaseOpeningScoreJournals(): void {
  for (const owner of [...journals.keys()]) releaseOpeningScoreJournal(owner);
}

export function openingScoreJournalCountForTests(): number {
  return journals.size;
}

export function openingScoreJournalOpen(owner: string): boolean {
  return journals.has(owner);
}

async function open(owner: string) {
  const safeOwner = [...owner].map(c => c.codePointAt(0)!.toString(16)).join('-');
  const defaultName = `anychess-opening-score-${safeOwner}.db`;
  const filename = resolveScoreDbFileName(safeOwner, defaultName);
  const db = await ExpoOpeningsSqlDatabase.open(filename);
  try {
    await db.exec(SCORE_SCHEMA);
    return db;
  } catch (error) {
    await db.close().catch(() => {});
    throw error;
  }
}

async function connection(owner: string, journal: ScoreJournal) {
  // An unsuccessful rollback retires the handle. Each owner has a serialized queue.
  if (journal.database && (await journal.database).usable === false) journal.database = undefined;
  journal.database ??= open(owner).catch(error => {
    journal.database = undefined;
    throw error;
  });
  return journal.database;
}

export function subscribeScore(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function summaryPayload(summary: ScoreSummary) {
  return JSON.stringify(summary);
}

function lineKey(line: ScoreLineKey) {
  return JSON.stringify([line.fileId, line.pathId]);
}

async function countEvents(db: OpeningsSqlDatabase) {
  const count = await db.getFirst<{ n: number }>('SELECT COUNT(*) AS n FROM score_events');
  return count?.n ?? 0;
}

async function writeProjectionMeta(db: OpeningsSqlDatabase, eventCount: number) {
  await db.run(
    `INSERT OR REPLACE INTO score_projection_meta (id, rebuilt_at, event_count) VALUES (1, ?, ?)`,
    [Date.now(), eventCount],
  );
}

async function projectedEventCount(db: OpeningsSqlDatabase) {
  const meta = await db.getFirst<{ event_count: number }>(
    'SELECT event_count FROM score_projection_meta WHERE id = 1',
  );
  return meta?.event_count ?? null;
}

async function replaceLineResults(
  db: OpeningsSqlDatabase,
  line: ScoreLineKey,
  results: readonly ScoreSummary[],
) {
  await db.run('DELETE FROM score_results WHERE file_id = ? AND path_id = ?', [line.fileId, line.pathId]);
  for (const result of results) {
    await db.run(UPSERT_SCORE_RESULT, [
      result.id, result.episodeId, result.line.fileId, result.line.pathId,
      result.accountedAt, result.endedAt, result.mode, summaryPayload(result),
    ]);
  }
}

async function rebuildAllResults(db: OpeningsSqlDatabase) {
  const rows = await db.getAll<{ payload: string }>('SELECT payload FROM score_effective_events');
  const results = projectScores(rows.map(row => JSON.parse(row.payload) as ScoreEvent))
    .map(({ attempts, ...summary }) => summary);
  await db.withTransaction(async (db) => {
    await db.run('DELETE FROM score_results', []);
    for (const result of results) {
      await db.run(UPSERT_SCORE_RESULT, [
        result.id, result.episodeId, result.line.fileId, result.line.pathId,
        result.accountedAt, result.endedAt, result.mode, summaryPayload(result),
      ]);
    }
    await writeProjectionMeta(db, rows.length);
  });
  return results;
}

/**
 * Run owner-scoped SQLite work on the journal tail so reads cannot interleave
 * with flushes/rebuilds after merely awaiting the previous promise.
 */
function enqueueJournal<T>(owner: string, work: (db: ExpoOpeningsSqlDatabase, journal: ScoreJournal) => Promise<T>) {
  assertScoreOwner(owner);
  const journal = journalFor(owner);
  const run = journal.tail.then(async () => {
    assertScoreOwner(owner);
    const result = await work(await connection(owner, journal), journal);
    assertScoreOwner(owner);
    return result;
  });
  journal.tail = run.then(() => undefined, () => undefined);
  return run;
}

/** Full rebuild from the canonical event journal (recovery / migration only). */
export async function rebuildScoreProjection(owner = activeScoreOwner()) {
  return enqueueJournal(owner, db => rebuildAllResults(db));
}

async function projectLine(db: OpeningsSqlDatabase, line: ScoreLineKey) {
  const rows = await db.getAll<{ payload: string }>(
    'SELECT payload FROM score_effective_events WHERE file_id = ? AND path_id = ?',
    [line.fileId, line.pathId],
  );
  return projectScores(rows.map(row => JSON.parse(row.payload) as ScoreEvent))
    .map(({ attempts, ...summary }) => summary);
}

/**
 * Incremental projection for touched lines only.
 * Bonus gates are per-line, so recalculating each touched line from its events
 * preserves inter-episode eligibility without rewriting unrelated lines.
 *
 * `event_count` may advance to the full journal size only when the previous meta
 * matched `countBeforeInsert`. Otherwise a later successful line would mask an
 * earlier failed projection (events durable, score_results stale).
 */
async function updateProjectionForLines(
  db: OpeningsSqlDatabase,
  lines: readonly ScoreLineKey[],
  eventCount: number,
) {
  const unique = new Map<string, ScoreLineKey>();
  for (const line of lines) unique.set(lineKey(line), line);
  await db.withTransaction(async (db) => {
    for (const line of unique.values()) {
      const results = await projectLine(db, line);
      await replaceLineResults(db, line, results);
    }
    await writeProjectionMeta(db, eventCount);
  });
}

/** Project this flush's lines, or rebuild when meta already lagged before insert. */
async function projectAfterDurableInsert(
  db: OpeningsSqlDatabase,
  lines: readonly ScoreLineKey[],
  countBeforeInsert: number,
) {
  const eventCount = await countEvents(db);
  const metaCount = await projectedEventCount(db);
  const contiguous = (metaCount ?? 0) === countBeforeInsert;
  if (!contiguous) {
    // Prior flush left durable events without a matching projection — recover.
    await rebuildAllResults(db);
    return;
  }
  if (lines.length === 0) {
    await writeProjectionMeta(db, eventCount);
    return;
  }
  await updateProjectionForLines(db, lines, eventCount);
}

async function ensureProjection(db: OpeningsSqlDatabase) {
  const metaCount = await projectedEventCount(db);
  const eventCount = await countEvents(db);
  if (metaCount == null || metaCount !== eventCount) {
    await rebuildAllResults(db);
  }
}

async function projectFromEvents(db: OpeningsSqlDatabase, line?: ScoreLineKey) {
  const rows = await db.getAll<{ payload: string }>(
    line ? 'SELECT payload FROM score_effective_events WHERE file_id = ? AND path_id = ?'
      : 'SELECT payload FROM score_effective_events',
    line ? [line.fileId, line.pathId] : [],
  );
  return projectScores(rows.map(row => JSON.parse(row.payload) as ScoreEvent))
    .map(({ attempts, ...summary }) => summary);
}

export function flushScore(owner = activeScoreOwner()) {
  // User appends are gated; flush itself must remain usable during an admitted restore.
  const flush = enqueueJournal(owner, async (db, journal) => {
    if (journal.pending.size === 0) return;
    const batch = [...journal.pending.entries()];
    const touchedLines: ScoreLineKey[] = [];
    for (const [, e] of batch) {
      if (e.line?.fileId && e.line.pathId) {
        touchedLines.push({ fileId: e.line.fileId, pathId: e.line.pathId });
      }
    }
    const countBeforeInsert = await countEvents(db);
    await db.withTransaction(async (db) => {
      for (const [, e] of batch) {
        await db.run(INSERT_SCORE_EVENT, [
          e.attemptId, e.sequence, e.episodeId, e.line?.fileId ?? null, e.line?.pathId ?? null,
          e.at, e.mode, JSON.stringify(e),
        ]);
      }
    });
    // Drop pending only after durable insert commit — Map deletes are not rolled back with SQLite.
    for (const [key] of batch) journal.pending.delete(key);
    await projectAfterDurableInsert(db, touchedLines, countBeforeInsert);
  });
  return flush.finally(() => {
    for (const listener of listeners) listener();
  });
}

export function appendScoreEvent(event: ScoreEvent, owner: string) {
  assertScoreOwner(owner);
  // A score accepted after close starts would sit in memory until the journal is released.
  if (guestOwnerCloseAdmissionClosed()) throw new Error('sqlitepreview_restore_in_progress');
  // Refuse writes while an exclusive restore/migration holds the common barrier.
  gateStorageWrite('openingScore.append');
  const key = JSON.stringify([event.attemptId, event.sequence]);
  const pending = journalFor(owner).pending;
  if (!pending.has(key)) pending.set(key, event);
  return flushScore(owner).finally(() => {
    getActiveCloudEngine().notifyScoreMutation(owner);
  });
}

export type ScoreLoad = {
  results: ScoreSummary[];
  started: number;
  unconfirmed: boolean;
  /** True when confirmed results could not be read; UI must not show a fake zero. */
  readFailed?: boolean;
};

export async function loadScore(line?: ScoreLineKey, owner = activeScoreOwner()): Promise<ScoreLoad> {
  try {
    return await enqueueJournal(owner, async (db, journal) => {
      const meta = await db.getFirst<{ started: number }>('SELECT started FROM score_meta');
      try {
        await ensureProjection(db);
        const rows = await db.getAll<{ payload: string }>(
          line
            ? 'SELECT payload FROM score_results WHERE file_id = ? AND path_id = ? ORDER BY accounted_at, id'
            : 'SELECT payload FROM score_results ORDER BY accounted_at, id',
          line ? [line.fileId, line.pathId] : [],
        );
        const results = rows.map(row => JSON.parse(row.payload) as ScoreSummary);
        const started = results.reduce(
          (earliest, result) => Math.min(earliest, result.accountedAt),
          meta?.started ?? Date.now(),
        );
        return { results, started, unconfirmed: journal.pending.size > 0 };
      } catch (projectionError) {
        // Projection write may fail while the event journal remains readable.
        try {
          const results = await projectFromEvents(db, line);
          const started = results.reduce(
            (earliest, result) => Math.min(earliest, result.accountedAt),
            meta?.started ?? Date.now(),
          );
          return {
            results,
            started,
            // Live event projection while durable score_results could not be refreshed.
            unconfirmed: true,
          };
        } catch {
          const err = projectionError instanceof Error
            ? projectionError
            : new Error(String(projectionError));
          (err as Error & { scoreReadFailed?: boolean }).scoreReadFailed = true;
          throw err;
        }
      }
    });
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error));
    if (!(err as Error & { scoreReadFailed?: boolean }).scoreReadFailed) {
      (err as Error & { scoreReadFailed?: boolean }).scoreReadFailed = true;
    }
    throw err;
  }
}

const IMMEDIATE_RETRY_MS = 5 * 60_000;

/** Recovers an interrupted presentation and groups immediate reopenings across both modes. */
export async function findScoreEpisode(owner: string, line: NonNullable<ScoreEvent['line']>, mode: ScoreEvent['mode']) {
  return enqueueJournal(owner, async db => {
    const row = await db.getFirst<{ episode_id: string }>(FIND_SCORE_EPISODE, [
      line.fileId, line.pathId, line.contentRevision, Date.now() - IMMEDIATE_RETRY_MS, mode,
    ]);
    return row?.episode_id;
  });
}

export async function loadScoreAttempts(
  line: ScoreLineKey,
  episodeId: string,
  owner = activeScoreOwner(),
) {
  return enqueueJournal(owner, async db => {
    const rows = await db.getAll<{ payload: string }>(`
      SELECT payload FROM score_events WHERE episode_id = ? AND file_id = ? AND path_id = ?
      ORDER BY date, attempt_id, sequence
    `, [episodeId, line.fileId, line.pathId]);
    return rows.map(row => JSON.parse(row.payload) as ScoreEvent)
      .filter(e => e.kind !== 'leave' && e.kind !== 'knowledge');
  });
}

/** Export confirmed events for diagnostics / future backup attachments (13D). */
export async function exportScoreEvents(owner = activeScoreOwner()) {
  return enqueueJournal(owner, async db => {
    const rows = await db.getAll<{ payload: string }>(
      'SELECT payload FROM score_events ORDER BY date, attempt_id, sequence',
    );
    return rows.map(row => JSON.parse(row.payload) as ScoreEvent);
  });
}

/** Merge a bounded page under the same owner queue as local score writes. */
export async function mergeScoreEvents(
  owner: string,
  events: readonly ScoreEvent[],
  checkpoint?: { generation: number; cursor: string; expectedCursor: string },
) {
  if (events.length > 250 || !events.every(isScoreEvent)) throw new Error('invalid_score_page');
  return enqueueJournal(owner, async (db) => {
    const touched: ScoreLineKey[] = [];
    const before = await countEvents(db);
    let inserted = 0;
    let collisions = 0;
    await db.withTransaction(async (db) => {
      if (checkpoint) {
        const current = await readScoreCheckpoint(db, checkpoint.generation);
        if (current.receivedCursor !== checkpoint.expectedCursor) throw new Error('stale_score_cursor');
      }
      for (const event of events) {
        const confirmReceipt = () => checkpoint && db.run(
          'INSERT OR IGNORE INTO score_received_events VALUES (?, ?, ?)',
          [checkpoint.generation, event.attemptId, event.sequence],
        );
        const key = [event.attemptId, event.sequence];
        const existing = await db.getFirst<{ payload: string }>(
          'SELECT payload FROM score_events WHERE attempt_id = ? AND sequence = ?', key,
        );
        const payload = JSON.stringify(event);
        if (existing) {
          if (documentPayloadsEqual(payload, existing.payload)) {
            await confirmReceipt();
            continue;
          }
          const previous = JSON.parse(existing.payload) as ScoreEvent;
          for (const candidate of [previous, event]) {
            await db.run(
              'INSERT OR IGNORE INTO score_event_conflicts (attempt_id, sequence, payload) VALUES (?, ?, ?)',
              [...key, JSON.stringify(candidate)],
            );
          }
          // A collision can change the projection without changing the event count.
          await db.run('DELETE FROM score_projection_meta WHERE id = 1', []);
          collisions++;
          continue;
        }
        await db.run(INSERT_SCORE_EVENT, [
          ...key, event.episodeId, event.line?.fileId ?? null, event.line?.pathId ?? null,
          event.at, event.mode, payload,
        ]);
        inserted++;
        await confirmReceipt();
        if (event.line) touched.push(event.line);
      }
      if (checkpoint) {
        await db.run(`INSERT INTO score_sync_checkpoint (generation, received_cursor)
          VALUES (?, ?) ON CONFLICT (generation)
          DO UPDATE SET received_cursor = excluded.received_cursor`, [checkpoint.generation, checkpoint.cursor]);
      }
    });
    if (inserted || collisions) await projectAfterDurableInsert(db, touched, before);
    return { inserted, collisions };
  }).finally(() => {
    for (const listener of listeners) listener();
  });
}

async function readScoreCheckpoint(db: OpeningsSqlDatabase, generation: number) {
  const row = await db.getFirst<{ uploaded_rowid: number; received_cursor: string }>(
    'SELECT uploaded_rowid, received_cursor FROM score_sync_checkpoint WHERE generation = ?', [generation],
  );
  return { uploadedRowid: row?.uploaded_rowid ?? 0, receivedCursor: row?.received_cursor ?? '0' };
}

export function loadScoreCheckpoint(owner: string, generation: number) {
  return enqueueJournal(owner, db => readScoreCheckpoint(db, generation));
}

export function readScoreUploadPage(owner: string, after: number, generation: number) {
  return enqueueJournal(owner, async db => {
    const rows = await db.getAll<{ rowid: number; payload: string }>(
      `SELECT e.rowid, e.payload FROM score_events e WHERE e.rowid > ? AND NOT EXISTS (
        SELECT 1 FROM score_received_events r WHERE r.generation = ?
          AND r.attempt_id = e.attempt_id AND r.sequence = e.sequence
      ) ORDER BY e.rowid LIMIT 250`, [after, generation],
    );
    const events: ScoreEvent[] = [];
    let through = after;
    let bytes = 2;
    for (const row of rows) {
      const size = utf8ByteLength(row.payload) + 1;
      if (size + 2 > 1024 * 1024) throw new Error('score_event_too_large');
      if (bytes + size > 1024 * 1024) break;
      bytes += size;
      through = row.rowid;
      events.push(JSON.parse(row.payload) as ScoreEvent);
    }
    return { through, events, more: rows.length === 250 || events.length < rows.length };
  });
}

export function acknowledgeScoreUpload(owner: string, generation: number, through: number) {
  return enqueueJournal(owner, db => db.run(`INSERT INTO score_sync_checkpoint (generation, uploaded_rowid)
    VALUES (?, ?) ON CONFLICT (generation)
    DO UPDATE SET uploaded_rowid = MAX(uploaded_rowid, excluded.uploaded_rowid)`, [generation, through]));
}

/** Capture the generation before document sync can replace the local marker. */
export function bindScoreWorkspace(owner: string, generation: number) {
  return enqueueJournal(owner, async db => {
    await db.run('INSERT OR IGNORE INTO score_workspace_binding (id, generation) VALUES (1, ?)', [generation]);
    const row = await db.getFirst<{ generation: number }>(
      'SELECT generation FROM score_workspace_binding WHERE id = 1',
    );
    if (!row) throw new Error('missing_score_workspace_binding');
    return row.generation;
  });
}

/** Confirmed portable snapshot. A quarantined identity cannot be exported as an ordinary event. */
export async function snapshotScoreForBackup(owner: string) {
  await flushScore(owner);
  return enqueueJournal(owner, async (db, journal) => {
    if (journal.pending.size) throw new Error('score_unconfirmed');
    if (await db.getFirst('SELECT 1 AS conflict FROM score_event_conflicts LIMIT 1')) {
      throw new Error('score_collision_requires_resolution');
    }
    const size = await db.getFirst<{ events: number; bytes: number }>(`
      SELECT COUNT(*) AS events, COALESCE(SUM(length(CAST(payload AS BLOB)) + 1), 0) AS bytes
      FROM score_events
    `);
    if (!size || size.events > MAX_SCORE_ATTACHMENT_EVENTS || size.bytes > MAX_SCORE_ATTACHMENT_BYTES) {
      throw new Error('score_attachment_too_large');
    }
    const rows = await db.getAll<{ payload: string }>(
      'SELECT payload FROM score_events ORDER BY attempt_id, sequence',
    );
    return rows.map(row => JSON.parse(row.payload) as ScoreEvent);
  });
}

export function stageScoreRestore(owner: string, id: string, events: readonly ScoreEvent[]) {
  return enqueueJournal(owner, db => db.withTransaction(async (db) => {
    await db.run('DELETE FROM score_restore_events', []);
    await db.run('DELETE FROM score_restore_state', []);
    await db.run("INSERT INTO score_restore_state VALUES (?, 'staged')", [id]);
    for (const e of events) {
      await db.run('INSERT INTO score_restore_events VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [id, e.attemptId, e.sequence, e.episodeId, e.line?.fileId ?? null, e.line?.pathId ?? null,
          e.at, e.mode, JSON.stringify(e)]);
    }
  }));
}

/** Called only after the document journal reaches its durable commit decision. */
export async function commitScoreRestore(
  owner: string, id: string, generation?: number,
  expected?: { current: string; staged: string },
) {
  await flushScore(owner);
  return enqueueJournal(owner, async (db, journal) => {
    if (journal.pending.size) throw new Error('score_unconfirmed');
    await db.withTransaction(async (db) => {
      const state = await db.getFirst<{ status: string }>('SELECT status FROM score_restore_state WHERE id = ?', [id]);
      if (state?.status === 'applied') return;
      if (state?.status !== 'staged') throw new Error('score_restore_stage_missing');
      if (expected) {
        // Compare under the same writer lock as publication, including the staged image.
        if (await db.getFirst('SELECT 1 AS conflict FROM score_event_conflicts LIMIT 1')) {
          throw new Error('score_changed');
        }
        for (const [table, digest] of [
          ['score_events', expected.current], ['score_restore_events', expected.staged],
        ] as const) {
          const filter = table === 'score_events' ? '' : ' WHERE restore_id = ?';
          const args = filter ? [id] : [];
          const size = await db.getFirst<{ n: number; bytes: number }>(
            `SELECT count(*) AS n, sum(length(CAST(payload AS BLOB))) AS bytes FROM ${table}${filter}`, args,
          );
          if (!size || size.n > MAX_SCORE_ATTACHMENT_EVENTS || size.bytes > MAX_SCORE_ATTACHMENT_BYTES) {
            throw new Error('score_attachment_too_large');
          }
          const rows = await db.getAll<{ payload: string }>(
            `SELECT payload FROM ${table}${filter} ORDER BY attempt_id, sequence`, args,
          );
          if ((await buildScoreAttachment(owner, rows.map(r => JSON.parse(r.payload)))).digest !== digest) {
            throw new Error('score_changed');
          }
        }
      }
      const checkpoint = await db.getAll('SELECT * FROM score_sync_checkpoint');
      const binding = await db.getAll('SELECT * FROM score_workspace_binding');
      await db.run('DELETE FROM score_restore_safety_events', []);
      await db.run('DELETE FROM score_restore_safety_conflicts', []);
      await db.run('INSERT INTO score_restore_safety_events SELECT * FROM score_events', []);
      await db.run('INSERT INTO score_restore_safety_conflicts SELECT * FROM score_event_conflicts', []);
      await db.run('INSERT OR REPLACE INTO score_restore_safety VALUES (1, ?, ?, ?)',
        [id, JSON.stringify(checkpoint), JSON.stringify(binding)]);
      await db.run('DELETE FROM score_event_conflicts', []);
      await db.run('DELETE FROM score_events', []);
      await db.run(`INSERT INTO score_events
        SELECT attempt_id, sequence, episode_id, file_id, path_id, date, mode, payload
        FROM score_restore_events WHERE restore_id = ?`, [id]);
      await db.run('DELETE FROM score_projection_meta', []);
      await db.run('DELETE FROM score_sync_checkpoint', []);
      await db.run('DELETE FROM score_received_events', []);
      if (generation !== undefined) {
        await db.run(
          'INSERT INTO score_received_events SELECT ?, attempt_id, sequence FROM score_events',
          [generation],
        );
      }
      // -1 prevents publishing a restored local image until the user decides A/B.
      await db.run('INSERT OR REPLACE INTO score_workspace_binding VALUES (1, ?)', [generation ?? -1]);
      await db.run("UPDATE score_restore_state SET status = 'applied' WHERE id = ?", [id]);
      await db.run('DELETE FROM score_restore_events WHERE restore_id = ?', [id]);
    });
    await ensureProjection(db);
  }).finally(() => { for (const listener of listeners) listener(); });
}

export function confirmScoreWorkspaceReplacement(owner: string, generation: number) {
  return enqueueJournal(owner, db => db.run(
    'INSERT OR REPLACE INTO score_workspace_binding VALUES (1, ?)', [generation],
  ));
}

export function hasScoreConflicts(owner: string) {
  return enqueueJournal(owner, async db =>
    !!(await db.getFirst('SELECT 1 AS conflict FROM score_event_conflicts LIMIT 1')));
}
