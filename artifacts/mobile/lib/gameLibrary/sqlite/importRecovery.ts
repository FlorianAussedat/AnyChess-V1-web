import type { OpeningsSqlDatabase as Db } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { requireProof as check } from './historicalLibrary.ts';
import { importJournalKey, importPayloadKey } from './importAdmission.ts';
import type { DurableImportGame } from './importIdentity.ts';
import { assertLibraryContinuity, type LibraryContinuity } from './publishedStore.ts';
import { libraryRoute } from './migrationCoordinator.ts';
import { runStorageExclusive } from '../../storage/storageCoordination.ts';
import type { RecoveryPort } from './workspaceRecovery.ts';

export type OpenImportJournal = {
  operation: string;
  digest: string;
  cursor: number;
  total: number;
  ids: string[];
  epoch: number;
  generation: string;
  lock: string;
  identity: string | null;
};

export function importAbandonedKey(generation: string, digest: string) {
  return 'import.abandoned.' + generation + '.' + digest;
}

export async function readOpenImportJournal(tx: Db, owner: string): Promise<OpenImportJournal | null> {
  const route = await libraryRoute(tx, owner);
  if (!route.generation) return null;
  const row = await tx.getFirst<{ value: string }>(
    'SELECT value FROM game_library_meta WHERE workspace_id=? AND generation=0 AND key=?',
    [owner, importJournalKey(Number(route.generation))],
  );
  if (!row) return null;
  const parsed = JSON.parse(row.value) as OpenImportJournal;
  check(
    parsed &&
      typeof parsed.digest === 'string' &&
      Number.isSafeInteger(parsed.cursor) &&
      Number.isSafeInteger(parsed.total) &&
      Array.isArray(parsed.ids) &&
      Number.isSafeInteger(parsed.epoch) &&
      typeof parsed.generation === 'string' &&
      typeof parsed.lock === 'string',
    'import_conflict',
  );
  return parsed;
}

/**
 * Close an interrupted import without deleting imported rows or the journaled intention.
 * Admission stays closed until this transaction commits.
 */
export async function abandonInterruptedImport(port: RecoveryPort, digest: string) {
  return runStorageExclusive(
    'library-mutation',
    port.owner,
    async (assertOwner) => {
      await assertOwner();
      const continuity = await port.db.withTransaction((tx) =>
        assertLibraryContinuity(tx, port.owner, port.kv),
      );
      await port.db.withTransaction(async (tx) => {
        await assertLibraryContinuity(tx, port.owner, port.kv, continuity);
        const journal = await readOpenImportJournal(tx, port.owner);
        check(journal, 'import_idle');
        check(journal.digest === digest && journal.operation === digest, 'import_conflict');
        check(
          journal.epoch === continuity.route.epoch &&
            journal.generation === continuity.route.generation &&
            journal.lock === continuity.route.lock &&
            journal.identity === continuity.identity,
          'stale_library',
        );
        const abandoned = importAbandonedKey(journal.generation, journal.digest);
        const existing = await tx.getFirst<{ value: string }>(
          'SELECT value FROM game_library_meta WHERE workspace_id=? AND generation=0 AND key=?',
          [port.owner, abandoned],
        );
        check(!existing, 'import_conflict');
        await tx.run('INSERT INTO game_library_meta VALUES(?,0,?,?)', [
          port.owner,
          abandoned,
          JSON.stringify({
            ...journal,
            abandoned: true,
          }),
        ]);
        await tx.run(
          'DELETE FROM game_library_meta WHERE workspace_id=? AND generation=0 AND key=?',
          [port.owner, importJournalKey(Number(journal.generation))],
        );
        await assertLibraryContinuity(tx, port.owner, port.kv, continuity);
      });
      return continuity;
    },
    { liveStorage: port.kv, db: port.db, detail: 'import-abandon' },
  );
}

export async function readImportPayload(
  tx: Db,
  owner: string,
  generation: string,
  digest: string,
): Promise<DurableImportGame[] | null> {
  const row = await tx.getFirst<{ value: string }>(
    'SELECT value FROM game_library_meta WHERE workspace_id=? AND generation=0 AND key=?',
    [owner, importPayloadKey(generation, digest)],
  );
  if (!row) return null;
  const games = JSON.parse(row.value) as DurableImportGame[];
  check(Array.isArray(games) && games.length > 1, 'import_conflict');
  return games;
}

/**
 * Finish an interrupted import from the durable payload written with the journal.
 * Consumer admission stays closed until the same digest is fully resumed.
 */
export async function resumeInterruptedImport(port: RecoveryPort) {
  const journal = await port.db.withTransaction((tx) => readOpenImportJournal(tx, port.owner));
  check(journal, 'import_idle');
  const games = await port.db.withTransaction((tx) =>
    readImportPayload(tx, port.owner, journal.generation, journal.digest),
  );
  check(games, 'import_payload_missing');
  check(games.length === journal.total && games.map((game) => game.id).join('\0') === journal.ids.join('\0'), 'import_conflict');
  const { applyRehearsalEdit } = await import('./rehearsalEdits.ts');
  const continuity = await port.db.withTransaction((tx) =>
    assertLibraryContinuity(tx, port.owner, port.kv),
  );
  check(
    continuity.route.epoch === journal.epoch &&
      continuity.route.generation === journal.generation &&
      continuity.route.lock === journal.lock &&
      continuity.identity === journal.identity,
    'stale_library',
  );
  await applyRehearsalEdit(port, { kind: 'add', games }, async () => {}, continuity);
  return { digest: journal.digest, total: journal.total };
}

export type { LibraryContinuity };
