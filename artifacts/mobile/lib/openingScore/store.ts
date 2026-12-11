import {
  FIND_SCORE_EPISODE, INSERT_SCORE_EVENT, SCORE_SCHEMA, UPSERT_SCORE_RESULT,
} from './schema';
import { ExpoOpeningsSqlDatabase } from '../openingsSqlite/ExpoOpeningsSqlDatabase';
import type { OpeningsSqlDatabase } from '../openingsSqlite/OpeningsSqliteDatabase';
import { projectScores, type ScoreEvent, type ScoreSummary } from './score';
import { getActiveCloudEngine } from '../cloud/cloudStore';

type ScoreLineKey = { fileId: string; pathId: string };

type ScoreJournal = {
  database?: Promise<ExpoOpeningsSqlDatabase>;
  pending: Map<string, ScoreEvent>;
  /** Serializes opens, flushes, rebuilds and loads for one owner. */
  tail: Promise<void>;
};

const journals = new Map<string, ScoreJournal>();
const listeners = new Set<() => void>();

export function activeScoreOwner() {
  return getActiveCloudEngine().getState().user?.id ?? 'guest';
}

function journalFor(owner: string) {
  const existing = journals.get(owner);
  if (existing) return existing;
  const journal: ScoreJournal = { pending: new Map(), tail: Promise.resolve() };
  journals.set(owner, journal);
  return journal;
}

async function open(owner: string) {
  const safeOwner = [...owner].map(c => c.codePointAt(0)!.toString(16)).join('-');
  const db = await ExpoOpeningsSqlDatabase.open(`anychess-opening-score-${safeOwner}.db`);
  await db.exec(SCORE_SCHEMA);
  return db;
}

function connection(owner: string, journal: ScoreJournal) {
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

/** Full rebuild from the canonical event journal (recovery / migration only). */
export async function rebuildScoreProjection(owner = activeScoreOwner()) {
  const journal = journalFor(owner);
  const work = journal.tail.then(async () => {
    const db = await connection(owner, journal);
    const rows = await db.getAll<{ payload: string }>('SELECT payload FROM score_events');
    const results = projectScores(rows.map(row => JSON.parse(row.payload) as ScoreEvent))
      .map(({ attempts, ...summary }) => summary);
    await db.withTransaction(async () => {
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
  });
  journal.tail = work.then(() => undefined, () => undefined);
  return work;
}

async function projectLine(db: OpeningsSqlDatabase, line: ScoreLineKey) {
  const rows = await db.getAll<{ payload: string }>(
    'SELECT payload FROM score_events WHERE file_id = ? AND path_id = ?',
    [line.fileId, line.pathId],
  );
  return projectScores(rows.map(row => JSON.parse(row.payload) as ScoreEvent))
    .map(({ attempts, ...summary }) => summary);
}

/**
 * Incremental projection for touched lines only.
 * Bonus gates are per-line, so recalculating each touched line from its events
 * preserves inter-episode eligibility without rewriting unrelated lines.
 */
async function updateProjectionForLines(
  db: OpeningsSqlDatabase,
  lines: readonly ScoreLineKey[],
  eventCount: number,
) {
  const unique = new Map<string, ScoreLineKey>();
  for (const line of lines) unique.set(lineKey(line), line);
  await db.withTransaction(async () => {
    for (const line of unique.values()) {
      const results = await projectLine(db, line);
      await replaceLineResults(db, line, results);
    }
    await writeProjectionMeta(db, eventCount);
  });
}

async function ensureProjection(db: OpeningsSqlDatabase) {
  const meta = await db.getFirst<{ event_count: number }>('SELECT event_count FROM score_projection_meta WHERE id = 1');
  const eventCount = await countEvents(db);
  if (!meta || meta.event_count !== eventCount) {
    const rows = await db.getAll<{ payload: string }>('SELECT payload FROM score_events');
    const results = projectScores(rows.map(row => JSON.parse(row.payload) as ScoreEvent))
      .map(({ attempts, ...summary }) => summary);
    await db.withTransaction(async () => {
      await db.run('DELETE FROM score_results', []);
      for (const result of results) {
        await db.run(UPSERT_SCORE_RESULT, [
          result.id, result.episodeId, result.line.fileId, result.line.pathId,
          result.accountedAt, result.endedAt, result.mode, summaryPayload(result),
        ]);
      }
      await writeProjectionMeta(db, eventCount);
    });
  }
}

async function projectFromEvents(db: OpeningsSqlDatabase, line?: ScoreLineKey) {
  const rows = await db.getAll<{ payload: string }>(
    line ? 'SELECT payload FROM score_events WHERE file_id = ? AND path_id = ?'
      : 'SELECT payload FROM score_events',
    line ? [line.fileId, line.pathId] : [],
  );
  return projectScores(rows.map(row => JSON.parse(row.payload) as ScoreEvent))
    .map(({ attempts, ...summary }) => summary);
}

export function flushScore(owner = activeScoreOwner()) {
  const journal = journalFor(owner);
  const flush = journal.tail.then(async () => {
    if (journal.pending.size === 0) return;
    const db = await connection(owner, journal);
    const batch = [...journal.pending.entries()];
    const touchedLines: ScoreLineKey[] = [];
    for (const [, e] of batch) {
      if (e.line?.fileId && e.line.pathId) {
        touchedLines.push({ fileId: e.line.fileId, pathId: e.line.pathId });
      }
    }
    await db.withTransaction(async () => {
      for (const [, e] of batch) {
        await db.run(INSERT_SCORE_EVENT, [
          e.attemptId, e.sequence, e.episodeId, e.line?.fileId ?? null, e.line?.pathId ?? null,
          e.at, e.mode, JSON.stringify(e),
        ]);
      }
    });
    // Drop pending only after durable insert commit — Map deletes are not rolled back with SQLite.
    for (const [key] of batch) journal.pending.delete(key);
    if (touchedLines.length === 0) {
      await writeProjectionMeta(db, await countEvents(db));
      return;
    }
    await updateProjectionForLines(db, touchedLines, await countEvents(db));
  });
  journal.tail = flush.catch(() => undefined);
  return flush.finally(() => {
    for (const listener of listeners) listener();
  });
}

export function appendScoreEvent(event: ScoreEvent, owner: string) {
  const key = JSON.stringify([event.attemptId, event.sequence]);
  const pending = journalFor(owner).pending;
  if (!pending.has(key)) pending.set(key, event);
  return flushScore(owner);
}

export type ScoreLoad = {
  results: ScoreSummary[];
  started: number;
  unconfirmed: boolean;
  /** True when confirmed results could not be read; UI must not show a fake zero. */
  readFailed?: boolean;
};

export async function loadScore(line?: ScoreLineKey, owner = activeScoreOwner()): Promise<ScoreLoad> {
  const journal = journalFor(owner);
  await Promise.resolve();
  await journal.tail;
  let db: ExpoOpeningsSqlDatabase;
  try {
    db = await connection(owner, journal);
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error));
    (err as Error & { scoreReadFailed?: boolean }).scoreReadFailed = true;
    throw err;
  }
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
}

const IMMEDIATE_RETRY_MS = 5 * 60_000;

/** Recovers an interrupted presentation and groups immediate reopenings across both modes. */
export async function findScoreEpisode(owner: string, line: NonNullable<ScoreEvent['line']>, mode: ScoreEvent['mode']) {
  const journal = journalFor(owner);
  await Promise.resolve();
  await journal.tail;
  const db = await connection(owner, journal);
  const row = await db.getFirst<{ episode_id: string }>(FIND_SCORE_EPISODE, [
    line.fileId, line.pathId, line.contentRevision, Date.now() - IMMEDIATE_RETRY_MS, mode,
  ]);
  return row?.episode_id;
}

export async function loadScoreAttempts(
  line: ScoreLineKey,
  episodeId: string,
  owner = activeScoreOwner(),
) {
  const journal = journalFor(owner);
  await journal.tail;
  const db = await connection(owner, journal);
  const rows = await db.getAll<{ payload: string }>(`
    SELECT payload FROM score_events WHERE episode_id = ? AND file_id = ? AND path_id = ?
    ORDER BY date, attempt_id, sequence
  `, [episodeId, line.fileId, line.pathId]);
  return rows.map(row => JSON.parse(row.payload) as ScoreEvent)
    .filter(e => e.kind !== 'leave' && e.kind !== 'knowledge');
}

/** Export confirmed events for diagnostics / future backup attachments (13D). */
export async function exportScoreEvents(owner = activeScoreOwner()) {
  const journal = journalFor(owner);
  await journal.tail;
  const db = await connection(owner, journal);
  const rows = await db.getAll<{ payload: string }>('SELECT payload FROM score_events ORDER BY date, attempt_id, sequence');
  return rows.map(row => JSON.parse(row.payload) as ScoreEvent);
}
