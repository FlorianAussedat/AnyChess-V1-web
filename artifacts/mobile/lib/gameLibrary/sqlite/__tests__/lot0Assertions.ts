/**
 * Shared Lot 0 guarantees. Positive tests call these on the nominal path.
 * Negative controls call the same functions after a fault on that path.
 * A foreign error must escape: only an assertion failure counts as a detected fault.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { OpeningsSqlDatabase } from '../../../openingsSqlite/OpeningsSqliteDatabase.ts';

export type ScoreEventLike = {
  attemptId: string;
  sequence: number;
  episodeId: string;
  kind: string;
  at: number;
  mode: string;
  line: unknown;
};

export type DurableProgress = {
  operationId: string;
  initialCursor: number;
  initialPhase: string;
  initialGeneration: string;
  commits: Array<{ operationId: string; cursor: number; phase: string; generation: string }>;
  reread: {
    operationId: string;
    cursor: number;
    phase: string;
    generation: string;
  };
  targetGeneration: string;
};

export function scoreDigest(events: readonly ScoreEventLike[]): string {
  return createHash('sha256').update(JSON.stringify(events)).digest('hex');
}

export function assertRestoredTitle(
  actual: string | null | undefined,
  expected: string,
  drift: string,
) {
  assert.equal(
    actual,
    expected,
    `field=display_name value=${String(actual)} expected=${expected} drift=${drift}`,
  );
  assert.notEqual(actual, drift, `field=display_name stayed at drift=${drift}`);
}

export function assertScoreEvents(
  actual: readonly ScoreEventLike[],
  expected: readonly ScoreEventLike[],
) {
  assert.equal(actual.length, expected.length, `field=score_count value=${actual.length} expected=${expected.length}`);
  assert.equal(
    scoreDigest(actual),
    scoreDigest(expected),
    `field=score_digest value=${scoreDigest(actual)} expected=${scoreDigest(expected)}`,
  );
  assert.deepEqual(actual, expected, 'field=score_events');
}

export function assertDurableProgress(progress: DurableProgress) {
  assert.equal(
    progress.initialCursor >= 0 && Number.isSafeInteger(progress.initialCursor),
    true,
    `field=initial_cursor value=${progress.initialCursor}`,
  );
  assert.ok(progress.operationId, 'field=operation_id value=missing');
  assert.ok(
    progress.commits.length > 0,
    `phase=${progress.initialPhase} field=after_commit value=none initial=${progress.initialCursor}`,
  );
  let previous = progress.initialCursor;
  let advanced = false;
  for (const commit of progress.commits) {
    assert.equal(
      commit.phase,
      'after_commit',
      `phase=${commit.phase} field=progress_phase value=${commit.cursor}`,
    );
    assert.equal(
      commit.operationId,
      progress.operationId,
      `field=operation_id value=${commit.operationId} expected=${progress.operationId}`,
    );
    assert.equal(
      commit.generation,
      progress.initialGeneration,
      `field=generation value=${commit.generation} expected=${progress.initialGeneration}`,
    );
    assert.ok(
      commit.cursor >= previous,
      `field=progress_cursor value=${commit.cursor} previous=${previous}`,
    );
    if (commit.cursor > progress.initialCursor) advanced = true;
    previous = commit.cursor;
  }
  assert.equal(
    advanced,
    true,
    `phase=${progress.initialPhase} field=after_commit value=${previous} initial=${progress.initialCursor}`,
  );
  assert.equal(
    progress.reread.operationId,
    progress.operationId,
    `field=operation_id reread=${progress.reread.operationId} expected=${progress.operationId}`,
  );
  assert.ok(
    progress.reread.cursor > progress.initialCursor,
    `phase=${progress.reread.phase} field=progress_cursor reread=${progress.reread.cursor} initial=${progress.initialCursor}`,
  );
  assert.equal(
    progress.reread.generation,
    progress.targetGeneration,
    `field=generation reread=${progress.reread.generation} expected=${progress.targetGeneration}`,
  );
}

export function assertReattachedSession(input: {
  portPresent: boolean;
  injectedStore: boolean;
  storeIsHistoricalSingleton: boolean;
  route: string | null;
  generation: string | null;
  expectedGeneration: string;
  title: string | null | undefined;
  expectedTitle: string;
  driftTitle: string;
  digest: string | null;
  expectedDigest: string;
}) {
  assert.equal(input.portPresent, true, 'field=session_port value=absent');
  assert.equal(input.injectedStore, true, 'field=injected_store value=false');
  assert.equal(
    input.storeIsHistoricalSingleton,
    false,
    'field=active_store value=historical_singleton',
  );
  assert.equal(input.route, 'sqlite_v1', `field=library_route value=${String(input.route)}`);
  assert.equal(
    input.generation,
    input.expectedGeneration,
    `field=active_generation value=${String(input.generation)} expected=${input.expectedGeneration}`,
  );
  assertRestoredTitle(input.title, input.expectedTitle, input.driftTitle);
  assert.equal(
    input.digest,
    input.expectedDigest,
    `field=library_digest value=${String(input.digest)} expected=${input.expectedDigest}`,
  );
}

export function requireExactAssertion(run: () => void, fragment: string) {
  try {
    run();
  } catch (error) {
    if (!(error instanceof assert.AssertionError)) throw error;
    if (!String(error.message).includes(fragment)) throw error;
    return String(error.message);
  }
  throw new Error(`guarantee did not fail: ${fragment}`);
}

export async function businessDigest(db: OpeningsSqlDatabase, generation: string) {
  const games = await db.getAll<{
    id: string;
    folder_id: string | null;
    display_name: string | null;
    moves_fingerprint: string;
    content_fingerprint: string;
    annotation_fingerprint: string;
    moves_json: string;
  }>(
    `SELECT id, folder_id, display_name, moves_fingerprint, content_fingerprint, annotation_fingerprint, moves_json
     FROM games WHERE workspace_id='guest' AND generation=? ORDER BY id`,
    [Number(generation)],
  );
  const annotations = await db.getAll<{ game_id: string; kind: string; payload_json: string }>(
    `SELECT game_id, kind, payload_json FROM game_annotations
     WHERE workspace_id='guest' AND generation=? ORDER BY game_id, kind`,
    [Number(generation)],
  );
  return createHash('sha256').update(JSON.stringify({ games, annotations })).digest('hex');
}

export async function readJournal(db: OpeningsSqlDatabase, target: number) {
  return db.getFirst<{ operation_id: string; state: string; progress_cursor: string }>(
    'SELECT operation_id, state, progress_cursor FROM migration_operations WHERE owner_id=? AND target_generation=?',
    ['guest', target],
  );
}

export async function bounded<T>(work: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(label)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
