/**
 * Decomposed integrity checks after a physical SQLite reopen.
 * Does not change `lengthOf` / `verifyRows` semantics.
 */
import type { OpeningsSqlDatabase } from '../openingsSqlite/OpeningsSqliteDatabase.ts';
import { sha256Hex } from '../personalBackup/integrity.ts';
import { emptyMigrationCounters } from '../gameLibrary/sqlite/migrationContract.ts';
import { lengthOf, verifyRows, type Counters } from '../gameLibrary/sqlite/migrationRows.ts';
import { historicalLibrary, parseHistorical } from '../gameLibrary/sqlite/historicalLibrary.ts';
import { libraryRoute } from '../gameLibrary/sqlite/migrationCoordinator.ts';

export type IntegrityAssertion = {
  id: string;
  ok: boolean;
  expected?: string | number | boolean | null;
  actual?: string | number | boolean | null;
  detail?: string;
};

export type IntegrityAfterReopenInput = {
  db: OpeningsSqlDatabase;
  owner: string;
  /** Number of games in the synthetic fixture (not migration record count). */
  expectedGames: number;
  sourceDocumentText: string;
  independentSourceDigest: string;
  published: {
    source: string | null;
    target: string | null;
    lastBatch?: string | null;
    counters?: Counters | null;
    generation?: number | null;
  };
  /** Digests captured before close, for cross-check. */
  priorTargetDigest: string | null;
};

export type IntegrityAfterReopenResult = {
  passed: boolean;
  assertions: IntegrityAssertion[];
  failingIds: string[];
  detail: string;
  lib: {
    games: number;
    folders: number;
    deleted: number;
    migratedRecords: number;
  };
};

function add(
  list: IntegrityAssertion[],
  id: string,
  ok: boolean,
  expected?: IntegrityAssertion['expected'],
  actual?: IntegrityAssertion['actual'],
  detail?: string,
) {
  list.push({ id, ok, expected, actual, detail });
}

export async function evaluateIntegrityAfterReopen(
  input: IntegrityAfterReopenInput,
): Promise<IntegrityAfterReopenResult> {
  const assertions: IntegrityAssertion[] = [];
  const lib = historicalLibrary(parseHistorical(input.sourceDocumentText));
  const expectedGames = lib.games.length;
  const expectedFolders = lib.folders.length;
  const expectedDeleted = lib.deleted.length;
  const migratedRecords = lengthOf(lib);

  add(
    assertions,
    'fixture_games_match_size',
    expectedGames === input.expectedGames,
    input.expectedGames,
    expectedGames,
    'lib.games.length must equal selected matrix size n (not lengthOf)',
  );

  const integrity =
    (await input.db.getFirst<{ integrity_check: string }>('PRAGMA integrity_check'))
      ?.integrity_check ?? null;
  add(assertions, 'integrity_check', integrity === 'ok', 'ok', integrity);

  const fkCount = (await input.db.getFirst<{ n: number }>('SELECT COUNT(*) n FROM pragma_foreign_key_check'))?.n ?? -1;
  add(assertions, 'foreign_key_check', fkCount === 0, 0, fkCount);

  const games =
    (await input.db.getFirst<{ n: number }>('SELECT COUNT(*) n FROM games'))?.n ?? null;
  add(assertions, 'games_count', games === expectedGames, expectedGames, games);

  const folders =
    (await input.db.getFirst<{ n: number }>('SELECT COUNT(*) n FROM game_folders'))?.n ?? null;
  add(assertions, 'folders_count', folders === expectedFolders, expectedFolders, folders);

  const sourceAgain = await sha256Hex(input.sourceDocumentText);
  add(
    assertions,
    'source_digest_independent',
    input.published.source === input.independentSourceDigest,
    input.independentSourceDigest,
    input.published.source,
  );
  add(
    assertions,
    'source_digest_reread',
    input.published.source === sourceAgain,
    sourceAgain,
    input.published.source,
  );
  add(
    assertions,
    'target_digest_stable',
    input.published.target != null &&
      input.priorTargetDigest != null &&
      input.published.target === input.priorTargetDigest,
    input.priorTargetDigest,
    input.published.target,
  );

  let routeOk = false;
  let backend: string | null = null;
  let generation: string | null = null;
  try {
    const route = await libraryRoute(input.db, input.owner);
    backend = route.backend;
    generation = route.generation;
    routeOk = route.backend === 'sqlite_v1';
  } catch (e) {
    add(
      assertions,
      'backend_published',
      false,
      'sqlite_v1',
      null,
      e instanceof Error ? e.message : String(e),
    );
  }
  if (backend != null) {
    add(assertions, 'backend_published', routeOk, 'sqlite_v1', backend);
    add(
      assertions,
      'generation_published',
      generation != null &&
        input.published.generation != null &&
        String(input.published.generation) === String(generation),
      input.published.generation,
      generation,
    );
  }

  add(
    assertions,
    'migrated_records_expected',
    migratedRecords === 1 + expectedFolders + expectedGames + expectedDeleted,
    1 + expectedFolders + expectedGames + expectedDeleted,
    migratedRecords,
    'lengthOf(lib) = 1 + folders + games + deleted (migration cursor span)',
  );

  let verifiedTarget: string | null = null;
  let verifyError: string | null = null;
  if (
    input.published.generation != null &&
    input.published.target &&
    input.published.lastBatch &&
    input.published.counters
  ) {
    try {
      verifiedTarget = await verifyRows(
        input.db,
        [input.owner, input.published.generation],
        lib,
        input.published.counters ?? emptyMigrationCounters(),
        input.published.target,
        input.published.lastBatch,
      );
    } catch (e) {
      verifyError = e instanceof Error ? e.message : String(e);
    }
  } else {
    verifyError = 'published_digests_incomplete';
  }

  add(
    assertions,
    'target_digest_recomputed',
    verifiedTarget != null && verifiedTarget === input.published.target,
    input.published.target,
    verifiedTarget,
    verifyError ?? undefined,
  );
  add(
    assertions,
    'verify_rows_projections_counters',
    verifyError == null && verifiedTarget != null,
    true,
    verifyError == null,
    verifyError ?? 'verifyRows completed (projections + counters + batch digests)',
  );

  // Annotations: prefer live count when counters available
  if (input.published.counters) {
    const annotations =
      (await input.db.getFirst<{ n: number }>('SELECT COUNT(*) n FROM game_annotations'))?.n ??
      null;
    add(
      assertions,
      'annotations_count',
      annotations === input.published.counters.annotationsCopied,
      input.published.counters.annotationsCopied,
      annotations,
    );
  }

  const failingIds = assertions.filter((a) => !a.ok).map((a) => a.id);
  const passed = failingIds.length === 0;
  const detail = passed
    ? `games=${games} folders=${folders} migratedRecords=${migratedRecords} integrity=ok verify=ok`
    : `FAILED[${failingIds.join(',')}] games=${games}/${expectedGames} folders=${folders}/${expectedFolders} migratedRecords=${migratedRecords} verify=${verifiedTarget ? 'digest_ok' : verifyError ?? 'n/a'}`;

  return {
    passed,
    assertions,
    failingIds,
    detail,
    lib: {
      games: expectedGames,
      folders: expectedFolders,
      deleted: expectedDeleted,
      migratedRecords,
    },
  };
}
