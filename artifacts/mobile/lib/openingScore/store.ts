import { FIND_SCORE_EPISODE, INSERT_SCORE_EVENT, SCORE_SCHEMA } from './schema';
import { ExpoOpeningsSqlDatabase } from '../openingsSqlite/ExpoOpeningsSqlDatabase';
import { projectScores, type ScoreEvent } from './score';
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

export function flushScore(owner = activeScoreOwner()) {
  const journal = journalFor(owner);
  const flush = journal.tail.then(async () => {
    const db = await connection(owner, journal);
    for (const [key, e] of journal.pending) {
      await db.run(INSERT_SCORE_EVENT,
        [e.attemptId, e.sequence, e.episodeId, e.line?.fileId ?? null, e.line?.pathId ?? null,
          e.at, e.mode, JSON.stringify(e)]);
      journal.pending.delete(key);
    }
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
  const rows = await db.getAll<{ payload: string }>(
    line ? 'SELECT payload FROM score_events WHERE file_id = ? AND path_id = ?'
      : 'SELECT payload FROM score_events',
    line ? [line.fileId, line.pathId] : [],
  );
  const meta = await db.getFirst<{ started: number }>('SELECT started FROM score_meta');
  const events = rows.map(row => JSON.parse(row.payload) as ScoreEvent);
  const started = events.reduce((earliest, e) => Math.min(earliest, e.at), meta?.started ?? Date.now());
  return { results: projectScores(events).map(({ attempts, ...summary }) => summary), started, unconfirmed: journal.pending.size > 0 };
}

const IMMEDIATE_RETRY_MS = 5 * 60_000;

/** Recovers an interrupted presentation and groups immediate reopenings across both modes. */
export async function findScoreEpisode(owner: string, line: NonNullable<ScoreEvent['line']>, mode: ScoreEvent['mode']) {
  const journal = journalFor(owner);
  await Promise.resolve();
  await journal.tail;
  const db = await connection(owner, journal);
  const row = await db.getFirst<{ episode_id: string }>(FIND_SCORE_EPISODE, [line.fileId, line.pathId, line.contentRevision, Date.now() - IMMEDIATE_RETRY_MS, mode]);
  return row?.episode_id;
}


export async function loadScoreAttempts(line: { fileId: string; pathId: string }, episodeId: string, owner = activeScoreOwner()) {
  const journal = journalFor(owner);
  await journal.tail;
  const db = await connection(owner, journal);
  const rows = await db.getAll<{ payload: string }>(`
    SELECT payload FROM score_events WHERE episode_id = ? AND file_id = ? AND path_id = ?
    ORDER BY date, attempt_id, sequence
  `, [episodeId, line.fileId, line.pathId]);
  return rows.map(row => JSON.parse(row.payload) as ScoreEvent).filter(e => e.kind !== 'leave' && e.kind !== 'knowledge');
}
