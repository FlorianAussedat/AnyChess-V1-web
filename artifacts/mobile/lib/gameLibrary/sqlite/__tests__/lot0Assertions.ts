/**
 * Shared Lot 0 guarantees. Positive tests call these on the nominal path.
 * Negative controls call the same functions after a fault on that path.
 * A foreign error must escape: only an assertion failure counts as a detected fault.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { OpeningsSqlDatabase } from '../../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { decodeAndValidateBackup } from '../../../personalBackup/format.ts';
import { sourceKey } from '../migrationSource.ts';
import { control, recover } from '../recoveryBlobs.ts';
import { libraryRoute } from '../migrationCoordinator.ts';
import {
  getProductRehearsalPort,
} from '../productRehearsalSession.ts';
import {
  getActiveGameLibraryStore,
  hasInjectedGameLibraryStore,
} from '../../activeLibraryStore.ts';
import { gameLibraryStore } from '../../GameLibraryStore.ts';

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
  expectedPhase: string;
};

export type CanonicalGame = {
  id: string;
  folderId: string | null;
  displayName: string | null;
  moves: unknown;
  annotations: unknown;
};

function normalizeAnnotations(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => {
      const row = (item ?? {}) as { kind?: string; updatedAt?: number; payload?: unknown };
      return {
        kind: row.kind ?? null,
        updatedAt: row.updatedAt ?? null,
        payload: row.payload ?? null,
      };
    })
    .sort((left, right) => String(left.kind).localeCompare(String(right.kind)));
}

export function durableCursor(raw: string | undefined, field: string) {
  assert.equal(
    typeof raw === 'string' && /^(0|[1-9][0-9]*)$/.test(raw),
    true,
    `field=${field} value=${String(raw)} not_integer`,
  );
  return Number(raw);
}

function requireIntegerCursor(value: number, field: string) {
  assert.equal(
    Number.isSafeInteger(value),
    true,
    `field=${field} value=${value} not_integer`,
  );
  assert.ok(value >= 0, `field=${field} value=${value}`);
}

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
  requireIntegerCursor(progress.initialCursor, 'initial_cursor');
  assert.ok(progress.operationId, 'field=operation_id value=missing');
  assert.ok(
    progress.commits.length > 0,
    `phase=${progress.initialPhase} field=after_commit value=none initial=${progress.initialCursor}`,
  );
  let previous = progress.initialCursor;
  let advanced = false;
  for (const commit of progress.commits) {
    requireIntegerCursor(commit.cursor, 'progress_cursor');
    assert.equal(
      commit.phase === 'copying' || commit.phase === 'validating' || commit.phase === 'published' || commit.phase === 'after_commit',
      true,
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
  requireIntegerCursor(progress.reread.cursor, 'reread_cursor');
  assert.equal(
    progress.reread.operationId,
    progress.operationId,
    `field=operation_id reread=${progress.reread.operationId} expected=${progress.operationId}`,
  );
  assert.ok(
    progress.reread.cursor >= previous,
    `field=progress_cursor reread=${progress.reread.cursor} last_commit=${previous}`,
  );
  assert.ok(
    progress.reread.cursor > progress.initialCursor,
    `phase=${progress.reread.phase} field=progress_cursor reread=${progress.reread.cursor} initial=${progress.initialCursor}`,
  );
  assert.equal(
    progress.reread.phase,
    progress.expectedPhase,
    `field=journal_state reread=${progress.reread.phase} expected=${progress.expectedPhase}`,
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

export function canonicalBusinessDigest(games: readonly CanonicalGame[]) {
  const normalized = [...games]
    .map((game) => ({
      id: game.id,
      folderId: game.folderId ?? null,
      displayName: game.displayName ?? null,
      moves: game.moves ?? null,
      annotations: normalizeAnnotations(game.annotations),
    }))
    .sort((left, right) => left.id.localeCompare(right.id));
  return createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
}

export async function canonicalBusinessDigestFromDb(db: OpeningsSqlDatabase, generation: string) {
  const games = await db.getAll<{
    id: string;
    folder_id: string | null;
    display_name: string | null;
    moves_json: string;
  }>(
    `SELECT id, folder_id, display_name, moves_json
     FROM games WHERE workspace_id='guest' AND generation=? ORDER BY id`,
    [Number(generation)],
  );
  const annotations = await db.getAll<{
    game_id: string;
    kind: string;
    payload_json: string;
    updated_at: number;
  }>(
    `SELECT game_id, kind, payload_json, updated_at FROM game_annotations
     WHERE workspace_id='guest' AND generation=? ORDER BY game_id, kind`,
    [Number(generation)],
  );
  const byGame = new Map<string, Array<{ kind: string; updatedAt: number; payload: unknown }>>();
  for (const row of annotations) {
    const list = byGame.get(row.game_id) ?? [];
    list.push({ kind: row.kind, updatedAt: row.updated_at, payload: JSON.parse(row.payload_json) });
    byGame.set(row.game_id, list);
  }
  return canonicalBusinessDigest(
    games.map((game) => ({
      id: game.id,
      folderId: game.folder_id,
      displayName: game.display_name,
      moves: JSON.parse(game.moves_json),
      annotations: byGame.get(game.id) ?? [],
    })),
  );
}

export async function canonicalBusinessDigestFromBackup(fileText: string) {
  // Sealed historical fixtures predate scopeDigest. This helper measures their
  // business content. It does not authorize a handoff or an automatic recovery.
  const decoded = await decodeAndValidateBackup(fileText, { allowLegacyUnauthenticated: true });
  assert.equal(decoded.ok, true, 'field=backup value=invalid');
  if (!decoded.ok) throw new Error('backup_invalid');
  const doc = JSON.parse(decoded.envelope.docs[sourceKey]!) as {
    games: Array<{
      id: string;
      folderId?: string | null;
      displayName?: string | null;
      moves?: unknown;
      annotations?: unknown;
    }>;
  };
  return canonicalBusinessDigest(
    doc.games.map((game) => ({
      id: game.id,
      folderId: game.folderId ?? null,
      displayName: game.displayName ?? null,
      moves: game.moves ?? null,
      annotations: game.annotations ?? [],
    })),
  );
}

export async function readPendingTargetText(db: OpeningsSqlDatabase) {
  const intent = await control(db, 'guest', 'restore_intent');
  assert.ok(intent, 'field=restore_intent value=absent');
  return db.withTransaction(async (tx) => {
    const plan = JSON.parse(await recover(tx, 'guest', intent!)) as { target: string };
    return recover(tx, 'guest', plan.target);
  });
}

export async function observeGameTitle(db: OpeningsSqlDatabase, generation: string, id = 'g0') {
  const row = await db.getFirst<{ name: string | null }>(
    'SELECT display_name AS name FROM games WHERE workspace_id=? AND generation=? AND id=?',
    ['guest', Number(generation), id],
  );
  return row?.name ?? null;
}

export async function observeJournal(db: OpeningsSqlDatabase, target: number) {
  const journal = await readJournal(db, target);
  return {
    operationId: journal?.operation_id ?? '',
    cursor: durableCursor(journal?.progress_cursor, 'progress_cursor'),
    phase: journal?.state ?? '',
    generation: (await control(db, 'guest', 'active_generation')) ?? '',
  };
}

export async function observeReattachment(db: OpeningsSqlDatabase, generation: string) {
  const store = getActiveGameLibraryStore();
  let title: string | null = null;
  try {
    title = (await store.getGame('g0'))?.displayName ?? null;
  } catch {
    title = null;
  }
  const route = await db.withTransaction((tx) => libraryRoute(tx, 'guest'));
  return {
    portPresent: Boolean(getProductRehearsalPort()),
    injectedStore: hasInjectedGameLibraryStore(),
    storeIsHistoricalSingleton: store === gameLibraryStore,
    route: route.backend,
    generation: (await control(db, 'guest', 'active_generation')) ?? null,
    title,
    digest: await canonicalBusinessDigestFromDb(db, generation),
  };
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
