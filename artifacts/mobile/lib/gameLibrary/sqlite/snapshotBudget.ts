import type { OpeningsSqlDatabase as Db } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { requireProof as check } from './historicalLibrary.ts';

// Bound the compatibility snapshot before asking SQLite for any lists. The
// budget covers projected variable-width payloads, not total JS heap usage.
// Large libraries must use pages + an explicit game detail read.
export async function checkSnapshotBudget(tx: Db, owner: string, generation: number) {
  let remaining = 8 * 1024 * 1024;
  for (const [table, columns] of Object.entries({
    games: [
      'id',
      'folder_id',
      'display_name',
      'headers_json',
      'initial_fen',
      'moves_json',
      'unknown_fields_json',
      'analysis_meta_json',
      'source_file_name',
      'platform',
      'external_id',
      'content_fingerprint',
      'moves_fingerprint',
      'annotation_fingerprint',
      'white',
      'black',
      'game_date',
      'result',
    ],
    game_sources: ['game_id', 'raw_pgn', 'provenance_json', 'raw_pgn_sha256'],
    game_annotations: ['game_id', 'kind', 'payload_json'],
    game_folders: ['id', 'name', 'parent_id', 'system_key'],
    game_deleted_entities: ['id', 'entity_kind'],
  })) {
    const size = columns.map((c) => 'COALESCE(length(CAST(' + c + ' AS BLOB)),0)').join('+');
    const row = await tx.getFirst<{ n: number; bytes: number }>(
      'SELECT count(*) n, COALESCE(sum(bytes),0) bytes FROM (SELECT ' +
        size +
        ' AS bytes FROM ' +
        table +
        ' WHERE workspace_id=? AND generation=? LIMIT 1001)',
      [owner, generation],
    );
    check(row && row.n <= 1000 && row.bytes <= remaining, 'library_page_required');
    remaining -= row.bytes;
  }
}
