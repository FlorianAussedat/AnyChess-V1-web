import type { TitleEdit } from './publishedArchive.ts';
import type {
  SqlValue,
  OpeningsSqlDatabase as Db,
} from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { utf8ByteLength } from '../../personalBackup/integrity.ts';
import { projectionFingerprints, sha256Hex } from './fingerprints.ts';
import { historicalLibrary, requireProof as check } from './historicalLibrary.ts';
import { emptyMigrationCounters } from './migrationContract.ts';
import { getActivePerfProbe } from '../../storageLab/perfProbe.ts';

type Library = ReturnType<typeof historicalLibrary>;
export type Counters = ReturnType<typeof emptyMigrationCounters>;
type Columns = Record<string, SqlValue>;
export const lengthOf = (lib: Library) =>
  1 + lib.folders.length + lib.games.length + lib.deleted.length;
export const batchSize = 100;

// Keep the exact document shape alongside the queryable projection. This also
// distinguishes null from missing and retains extension fields on every object.
function item(lib: Library, index: number) {
  if (!index) return lib.header;
  index--;
  if (index < lib.folders.length) return lib.folders[index];
  index -= lib.folders.length;
  return index < lib.games.length ? lib.games[index] : lib.deleted[index - lib.games.length];
}
function canonicalCore(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonicalCore).join(',') + ']';
  if (value && typeof value === 'object')
    return (
      '{' +
      Object.keys(value)
        .sort()
        .map((k) => JSON.stringify(k) + ':' + canonicalCore((value as Record<string, unknown>)[k]))
        .join(',') +
      '}'
    );
  return JSON.stringify(value);
}
/** Timed wrapper — one enter/leave per top-level call (recursion is uninstrumented). */
function canonical(value: unknown): string {
  const probe = getActivePerfProbe();
  if (!probe) return canonicalCore(value);
  let out = '';
  probe.enter('canonical');
  try {
    out = canonicalCore(value);
  } finally {
    probe.leave('canonical');
  }
  return out;
}
export async function batch(
  db: Db,
  scope: [string, number],
  lib: Library,
  start: number,
  counts: Counters,
  verify: boolean,
  verifiedTitles?: ReadonlyMap<string, TitleEdit>,
) {
  const probe = getActivePerfProbe();
  const outer = verify ? 'verify_projections' : 'copy';
  const run = async () => {
    let end = start,
      bytes = 0;
    const hashes: string[] = [];
    const fingerprint = projectionFingerprints();
    // Subpages never span a journal commit. Fixed table/column names come
    // exclusively from the projection below, never from document contents.
    const pending = new Map<string, { keys: string[]; rows: Columns[] }>();
    let queuedBytes = 0;
    async function flush() {
      // A flush can split annotations from their parent. Always write parents first.
      for (const table of [
        'game_library_meta',
        'game_folders',
        'games',
        'game_sources',
        'game_annotations',
        'game_deleted_entities',
      ]) {
        const group = pending.get(table);
        if (!group) continue;
        const { keys, rows } = group;
        if (!verify) {
          const columns = Object.keys(rows[0]);
          const tuple = '(' + columns.map(() => '?').join(',') + ')';
          const sql =
            'INSERT INTO ' +
            table +
            ' (' +
            columns.join(',') +
            ') VALUES ' +
            rows.map(() => tuple).join(',');
          const insert = () =>
            db.run(
              sql,
              rows.flatMap((row) => columns.map((k) => row[k])),
            );
          if (probe) await probe.span('sqlite_insert', insert);
          else await insert();
          continue;
        }
        const tuple = '(' + keys.map(() => '?').join(',') + ')';
        const sql =
          'SELECT * FROM ' +
          table +
          ' WHERE workspace_id=? AND generation=? AND (' +
          keys.join(',') +
          ') IN (VALUES ' +
          rows.map(() => tuple).join(',') +
          ') LIMIT ' +
          (rows.length + 1);
        const read = () =>
          db.getAll<Columns>(sql, [...scope, ...rows.flatMap((row) => keys.map((k) => row[k]))]);
        const actual = probe ? await probe.span('sqlite_select', read) : await read();
        check(actual.length === rows.length, 'projection_mismatch');
        const key = (r: Columns) => JSON.stringify(keys.map((k) => r[k]));
        const byKey = new Map(actual.map((row) => [key(row), row]));
        for (const data of rows) {
          const id = key(data),
            stored = byKey.get(id);
          check(
            stored &&
              Object.keys(stored).length === Object.keys(data).length &&
              Object.keys(data).every((k) => Object.is(stored[k], data[k])),
            'projection_mismatch',
          );
          byKey.delete(id);
          if (table === 'game_library_meta')
            hashes.push(await sha256Hex(canonical(JSON.parse(String(stored.value)))));
        }
        check(byKey.size === 0, 'projection_mismatch');
      }
      pending.clear();
      queuedBytes = 0;
    }
    async function row(table: string, keys: Columns, fields: Columns) {
      const data: Columns = { workspace_id: scope[0], generation: scope[1], ...keys, ...fields };
      const size = Object.values(data).reduce<number>(
        (sum, v) => sum + (typeof v === 'string' ? utf8ByteLength(v) : 8),
        0,
      );
      if (pending.get(table)?.rows.length === 32 || queuedBytes + size > 256 * 1024) await flush();
      if (!pending.has(table)) pending.set(table, { keys: Object.keys(keys), rows: [] });
      pending.get(table)!.rows.push(data);
      queuedBytes += size;
      return data;
    }
    while (end < lengthOf(lib) && end - start < batchSize) {
      const i = end,
        value = item(lib, i),
        text = JSON.stringify(value),
        size = utf8ByteLength(text);
      if (bytes && bytes + size > 1024 * 1024) break;
      check(size <= 8 * 1024 * 1024, 'record_too_large');
      bytes += size;
      end++;
      const stored = await row('game_library_meta', { key: 'archive.' + i }, { value: text });
      if (!verify) hashes.push(await sha256Hex(canonical(JSON.parse(String(stored.value)))));
      if (i === 0) continue;
      if (i <= lib.folders.length) {
        const f = lib.folders[i - 1];
        await row(
          'game_folders',
          { id: f.id },
          {
            name: f.name,
            parent_id: f.parentId,
            system_key: f.systemKey ?? null,
            sort_index: i - 1,
            created_at: f.createdAt,
            updated_at: f.updatedAt,
            revision: 1,
          },
        );
        counts.foldersCopied++;
        continue;
      }
      const index = i - 1 - lib.folders.length;
      if (index >= lib.games.length) {
        await row(
          'game_deleted_entities',
          { id: lib.deleted[index - lib.games.length] },
          { entity_kind: 'unknown', deleted_at: 0 },
        );
        counts.deletedCopied++;
        continue;
      }
      const g = lib.games[index],
        fp = await fingerprint(g);
      await row(
        'games',
        { id: g.id },
        {
          folder_id: g.folderId ?? null,
          display_name: g.displayName ?? null,
          moves_fingerprint: fp.moves,
          content_fingerprint: fp.content,
          annotation_fingerprint: fp.annotation,
          headers_json: JSON.stringify(g.headers),
          initial_fen: g.initialFen,
          moves_json: JSON.stringify(g.moves),
          has_variations: Number(g.hasVariations),
          result: g.headers.result ?? null,
          white: g.headers.white ?? null,
          black: g.headers.black ?? null,
          game_date: g.headers.date ?? null,
          imported_at: g.source.importedAt,
          updated_at: g.updatedAt ?? g.source.importedAt,
          revision: g.revision ?? 1,
          source_file_name: g.source.fileName ?? null,
          platform: g.platform ?? null,
          external_id: g.externalId ?? null,
          unknown_fields_json: g.unknownFields == null ? null : JSON.stringify(g.unknownFields),
          ...(verify ? verifiedTitles?.get(g.id) : undefined),
          analysis_meta_json: g.analysis == null ? null : JSON.stringify(g.analysis),
        },
      );
      counts.gamesCopied++;
      await row(
        'game_sources',
        { game_id: g.id },
        {
          raw_pgn: g.source.rawPgn ?? '',
          raw_pgn_sha256: fp.rawPgnSha256,
          provenance_json: JSON.stringify(g.source),
        },
      );
      counts.sourcesCopied++;
      for (const a of g.annotations ?? []) {
        await row(
          'game_annotations',
          { game_id: g.id, kind: a.kind },
          { payload_json: JSON.stringify(a.payload), updated_at: a.updatedAt },
        );
        counts.annotationsCopied++;
      }
    }
    await flush();
    counts.bytesCopied += bytes;
    return { end, digest: await sha256Hex(JSON.stringify([start, end, hashes])) };
  };
  if (!probe) return run();
  return probe.span(outer, run);
}
export async function verifyRows(
  db: Db,
  scope: [string, number],
  lib: Library,
  expected: Counters,
  chain: string,
  last: string,
  verifiedTitles?: ReadonlyMap<string, TitleEdit>,
) {
  const probe = getActivePerfProbe();
  const counts = emptyMigrationCounters();
  let cursor = 0,
    digest = '',
    tail = '',
    batches = 0;
  while (cursor < lengthOf(lib)) {
    const page = await batch(db, scope, lib, cursor, counts, true, verifiedTitles);
    batches++;
    const proof = probe
      ? await probe.span('sqlite_select', () =>
          db.getFirst<{ value: string }>(
            'SELECT value FROM game_library_meta WHERE workspace_id=? AND generation=? AND key=?',
            [...scope, 'batch.' + cursor],
          ),
        )
      : await db.getFirst<{ value: string }>(
          'SELECT value FROM game_library_meta WHERE workspace_id=? AND generation=? AND key=?',
          [...scope, 'batch.' + cursor],
        );
    check(page.digest === proof?.value, 'batch_mismatch');
    digest = probe
      ? await probe.span('recompute_digests', () => sha256Hex(digest + page.digest))
      : await sha256Hex(digest + page.digest);
    tail = page.digest;
    cursor = page.end;
  }
  check(
    chain === digest && last === tail && canonical(counts) === canonical(expected),
    'digest_mismatch',
  );
  for (const [table, n] of Object.entries({
    game_library_meta: cursor + batches,
    games: counts.gamesCopied,
    game_folders: counts.foldersCopied,
    game_annotations: counts.annotationsCopied,
    game_sources: counts.sourcesCopied,
    game_deleted_entities: counts.deletedCopied,
  })) {
    const actual = probe
      ? await probe.span('sqlite_select', () =>
          db.getFirst<{ n: number }>(
            'SELECT COUNT(*) n FROM ' + table + ' WHERE workspace_id=? AND generation=?',
            scope,
          ),
        )
      : await db.getFirst<{ n: number }>(
          'SELECT COUNT(*) n FROM ' + table + ' WHERE workspace_id=? AND generation=?',
          scope,
        );
    check(actual?.n === n, 'count_mismatch');
  }
  if (probe) {
    await probe.span('fk_check', async () => {
      check(!(await db.getFirst('PRAGMA foreign_key_check')), 'foreign_key');
    });
    await probe.span('integrity_check', async () => {
      const integrity = await db.getAll<{ integrity_check: string }>('PRAGMA integrity_check');
      check(integrity.length === 1 && integrity[0].integrity_check === 'ok', 'integrity');
    });
  } else {
    check(!(await db.getFirst('PRAGMA foreign_key_check')), 'foreign_key');
    const integrity = await db.getAll<{ integrity_check: string }>('PRAGMA integrity_check');
    check(integrity.length === 1 && integrity[0].integrity_check === 'ok', 'integrity');
  }
  return digest;
}
