import type { OpeningsSqlDatabase as Db } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { requireProof as check } from './historicalLibrary.ts';

export function importJournalKey(generation: number) {
  return 'import.journal.' + generation;
}

export function importDoneKey(generation: number, digest: string) {
  return 'import.done.' + generation + '.' + digest;
}

export function importPayloadKey(generation: number | string, digest: string) {
  return 'import.payload.' + generation + '.' + digest;
}

/**
 * Consumer admission while an import journal is open.
 * libraryRoute stays readable. The import coordinator resumes with its own handle.
 *
 * Durable contract for an unpredictable interruption:
 * - the journal, the committed prefix, and the closed admission stay until the same digest resumes;
 * - resume of that digest continues from the journal cursor and seals only when every stored row matches;
 * - abandonment moves the journal to import.abandoned.<generation>.<digest> and does not delete imported rows.
 */
export async function assertImportIdle(tx: Db, owner: string, generation: number | string | null) {
  if (generation == null) return;
  const row = await tx.getFirst<{ value: string }>(
    'SELECT value FROM game_library_meta WHERE workspace_id=? AND generation=0 AND key=?',
    [owner, importJournalKey(Number(generation))],
  );
  check(!row, 'import_pending');
}
