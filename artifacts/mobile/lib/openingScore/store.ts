import {
  FIND_SCORE_EPISODE, INSERT_SCORE_EVENT, SCORE_SCHEMA, UPSERT_SCORE_RESULT,
} from './schema';
import { ExpoOpeningsSqlDatabase } from '../openingsSqlite/ExpoOpeningsSqlDatabase';
import { projectScores, type ScoreEvent, type ScoreSummary } from './score';
import { getActiveCloudEngine } from '../cloud/cloudStore';

type ScoreJournal = {
  database?: Promise<ExpoOpeningsSqlDatabase>;
  pending: Map<string, ScoreEvent>;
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

async function writeProjection(db: ExpoOpeningsSqlDatabase, results: readonly ScoreSummary[]) {
  await db.run('DELETE FROM score_results', []);
  for (const result of results) {
    await db.run(UPSERT_SCORE_RESULT, [
      result.id, result.episodeId, result.line.fileId, result.line.pathId,
      result.accountedAt, result.endedAt, result.mode, summaryPayload(result),
    ]);
  }
  const count = await db.getFirst<{ n: number }>('SELECT COUNT(*) AS n FROM score_events');
  await db.run(
    `INSERT OR REPLACE INTO score_projection_meta (id, rebuilt_at, event_count) VALUES (1, ?, ?)`,
    [Date.now(), count?.n ?? 0],
  );
}

/** Full rebuild from the canonical event journal. */
export async function rebuildScoreProjection(owner = activeScoreOwner()) {
  const journal = journalFor(owner);
  await journal.tail;
  const db = await connection(owner, journal);
  const rows = await db.getAll<{ payload: string }>('SELECT payload FROM score_events');
  const events = rows.map(row => JSON.parse(row.payload) as ScoreEvent);
  const results = projectScores(events).map(({ attempts, ...summary }) => summary);
  await writeProjection(db, results);
  return results;
}

async function ensureProjection(db: ExpoOpeningsSqlDatabase) {
  const meta = await db.getFirst<{ event_count: number }>('SELECT event_count FROM score_projection_meta WHERE id = 1');
  const count = await db.getFirst<{ n: number }>('SELECT COUNT(*) AS n FROM score_events');
  if (!meta || meta.event_count !== (count?.n ?? 0)) {
    const rows = await db.getAll<{ payload: string }>('SELECT payload FROM score_events');
    const events = rows.map(row => JSON.parse(row.payload) as ScoreEvent);
    await writeProjection(db, projectScores(events).map(({ attempts, ...summary }) => summary));
  }
}

async function projectFromEvents(db: ExpoOpeningsSqlDatabase, line?: { fileId: string; pathId: string }) {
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
    const db = await connection(owner, journal);
    const touchedEpisodes = new Set<string>();
    for (const [key, e] of journal.pending) {
      await db.run(INSERT_SCORE_EVENT,
        [e.attemptId, e.sequence, e.episodeId, e.line?.fileId ?? null, e.line?.pathId ?? null,
          e.at, e.mode, JSON.stringify(e)]);
      touchedEpisodes.add(e.episodeId);
      journal.pending.delete(key);
    }
    if (touchedEpisodes.size === 0) return;
    // Rebuild from the full journal so cross-episode bonus gates stay consistent.
    const rows = await db.getAll<{ payload: string }>('SELECT payload FROM score_events');
    const events = rows.map(row => JSON.parse(row.payload) as ScoreEvent);
    await writeProjection(db, projectScores(events).map(({ attempts, ...summary }) => summary));
  });
  journal.tail = flush.catch(() => {});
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

export async function loadScore(line?: { fileId: string; pathId: string }, owner = activeScoreOwner()) {
  const journal = journalFor(owner);
  await Promise.resolve();
  await journal.tail;
  const db = await connection(owner, journal);
  const meta = await db.getFirst<{ started: number }>('SELECT started FROM score_meta');
  let results: ScoreSummary[] = [];
  try {
    await ensureProjection(db);
    const rows = await db.getAll<{ payload: string }>(
      line
        ? 'SELECT payload FROM score_results WHERE file_id = ? AND path_id = ? ORDER BY accounted_at, id'
        : 'SELECT payload FROM score_results ORDER BY accounted_at, id',
      line ? [line.fileId, line.pathId] : [],
    );
    results = rows.map(row => JSON.parse(row.payload) as ScoreSummary);
  } catch {
    // Projection writes can fail while event reads still work (or the DB is empty).
    try {
      results = await projectFromEvents(db, line);
    } catch {
      results = [];
    }
  }
  const started = results.reduce(
    (earliest, result) => Math.min(earliest, result.accountedAt),
    meta?.started ?? Date.now(),
  );
  return { results, started, unconfirmed: journal.pending.size > 0 };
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
  line: { fileId: string; pathId: string },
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
