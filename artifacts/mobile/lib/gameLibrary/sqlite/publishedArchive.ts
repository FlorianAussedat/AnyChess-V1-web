import type { OpeningsSqlDatabase as Db } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { ANYCHESS_BACKUP_LIMITS } from '../../personalBackup/types.ts';
import { utf8ByteLength } from '../../personalBackup/integrity.ts';
import { historicalLibrary, parseHistorical, requireProof as check } from './historicalLibrary.ts';
import { verifyRows } from './migrationRows.ts';
import { sha256Hex } from './fingerprints.ts';

export type TitleEdit = { display_name: string | null; updated_at: number; revision: number };

// The migration archive is immutable. Seal post-publication title edits separately
// in the same transaction as the game row.
export async function sealTitle(
  tx: Db,
  owner: string,
  generation: number,
  id: string,
  edit: TitleEdit,
) {
  const key = 'title.' + generation + '.' + id;
  await tx.run(
    'INSERT INTO game_library_meta VALUES(?,0,?,?) ON CONFLICT(workspace_id,generation,key) DO UPDATE SET value=excluded.value',
    [owner, key, await sha256Hex(JSON.stringify([owner, generation, id, edit]))],
  );
}

export type MutationSeal = {
  kind: string;
  id: string;
  at: number;
};

const REVISION_KEY = 'mutation_revision';

function mutationPrefix(generation: number) {
  return 'mutation.' + generation + '.';
}

function generationRevisionKey(generation: number) {
  return REVISION_KEY + '.' + generation;
}

/**
 * Contiguous seal count for one generation.
 * A hole, a non-integer suffix, or a revision that does not match the count is refused.
 */
export async function mutationSequence(tx: Db, owner: string, generation: number) {
  const prefix = mutationPrefix(generation);
  const rows = await tx.getAll<{ key: string }>(
    `SELECT key FROM game_library_meta
     WHERE workspace_id=? AND generation=0 AND key GLOB ?`,
    [owner, prefix + '*'],
  );
  const seqs = rows.map((row) => {
    const suffix = row.key.slice(prefix.length);
    check(/^[1-9][0-9]*$/.test(suffix), 'mutation_sequence_gap');
    const seq = Number(suffix);
    check(Number.isSafeInteger(seq), 'mutation_sequence_gap');
    return seq;
  });
  seqs.sort((a, b) => a - b);
  for (let i = 0; i < seqs.length; i++) check(seqs[i] === i + 1, 'mutation_sequence_gap');
  const generationRevision = await tx.getFirst<{ value: string }>(
    'SELECT value FROM game_library_meta WHERE workspace_id=? AND generation=0 AND key=?',
    [owner, generationRevisionKey(generation)],
  );
  if (generationRevision) {
    check(generationRevision.value === String(seqs.length), 'mutation_sequence_gap');
  } else if (seqs.length > 0) {
    // Libraries sealed before the per-generation key still carry the global revision.
    const revision = await tx.getFirst<{ value: string }>(
      'SELECT value FROM game_library_meta WHERE workspace_id=? AND generation=0 AND key=?',
      [owner, REVISION_KEY],
    );
    check(revision?.value === String(seqs.length), 'mutation_sequence_gap');
  }
  return seqs.length;
}

/**
 * Durable proof of a legitimate post-migration structural edit.
 * Does not rewrite sealed archive.* keys — historical migration integrity stays intact.
 * The next sequence is the contiguous revision plus one. An existing seal is never replaced.
 */
export async function sealMutation(
  tx: Db,
  owner: string,
  generation: number,
  edit: MutationSeal,
) {
  const current = await mutationSequence(tx, owner, generation);
  const seq = current + 1;
  const key = mutationPrefix(generation) + seq;
  const existing = await tx.getFirst<{ value: string }>(
    'SELECT value FROM game_library_meta WHERE workspace_id=? AND generation=0 AND key=?',
    [owner, key],
  );
  check(!existing, 'mutation_seal_exists');
  await tx.run('INSERT INTO game_library_meta VALUES(?,0,?,?)', [
    owner,
    key,
    await sha256Hex(JSON.stringify([owner, generation, seq, edit])),
  ]);
  const generationKey = generationRevisionKey(generation);
  const generationRevision = await tx.getFirst<{ value: string }>(
    'SELECT value FROM game_library_meta WHERE workspace_id=? AND generation=0 AND key=?',
    [owner, generationKey],
  );
  if (!generationRevision) {
    // Adopt the verified legacy revision. Do not reset it. The new seal then advances it.
    await tx.run('INSERT INTO game_library_meta VALUES(?,0,?,?)', [
      owner,
      generationKey,
      String(current),
    ]);
  }
  if (current === 0 && !generationRevision) {
    await tx.run(
      'UPDATE game_library_meta SET value=? WHERE workspace_id=? AND generation=0 AND key=? AND value=?',
      [String(seq), owner, generationKey, '0'],
    );
  } else {
    await tx.run(
      'UPDATE game_library_meta SET value=? WHERE workspace_id=? AND generation=0 AND key=? AND value=?',
      [String(seq), owner, generationKey, String(current)],
    );
  }
  const generationWritten = await tx.getFirst<{ value: string }>(
    'SELECT value FROM game_library_meta WHERE workspace_id=? AND generation=0 AND key=?',
    [owner, generationKey],
  );
  check(generationWritten?.value === String(seq), 'mutation_sequence_gap');
  const revision = await tx.getFirst<{ value: string }>(
    'SELECT value FROM game_library_meta WHERE workspace_id=? AND generation=0 AND key=?',
    [owner, REVISION_KEY],
  );
  if (!revision) {
    await tx.run('INSERT INTO game_library_meta VALUES(?,0,?,?)', [owner, REVISION_KEY, String(seq)]);
  } else {
    await tx.run(
      'UPDATE game_library_meta SET value=? WHERE workspace_id=? AND generation=0 AND key=?',
      [String(seq), owner, REVISION_KEY],
    );
  }
}

/** Read sealed migration archives without comparing them to live SQL rows. */
export async function readSealedMigrationDocument(
  tx: Db,
  owner: string,
  generation: number,
  operation: string,
  workspace: string | null,
) {
  const scope: [string, number] = [owner, generation];
  const journal = await tx.getFirst<{
    counters_json: string;
    digests_json: string;
    progress_cursor: string;
    detail_json: string;
  }>(
    "SELECT counters_json,digests_json,progress_cursor,detail_json FROM migration_operations WHERE operation_id=? AND owner_id=? AND target_generation=? AND state='published'",
    [operation, ...scope],
  );
  check(journal, 'journal_conflict');
  const detail = JSON.parse(journal.detail_json);
  check(
    detail.protocol === '02C' && detail.remote === (await sha256Hex(workspace ?? '')),
    'stale_library',
  );
  const counts = JSON.parse(journal.counters_json);
  const proofs = JSON.parse(journal.digests_json);
  const total = 1 + counts.foldersCopied + counts.gamesCopied + counts.deletedCopied;
  const max = ANYCHESS_BACKUP_LIMITS.maxSingleDocBytes;
  check(
    Number.isSafeInteger(total) && total > 0 && String(total) === journal.progress_cursor,
    'count_mismatch',
  );
  const size = await tx.getFirst<{ n: number; bytes: number }>(
    "SELECT count(*) n,sum(length(CAST(value AS BLOB))) bytes FROM game_library_meta WHERE workspace_id=? AND generation=? AND key GLOB 'archive.*'",
    scope,
  );
  check(size && size.n === total, 'count_mismatch');
  check(size.bytes <= max, 'record_too_large');
  const records = [];
  for (let start = 0; start < total; start += 32) {
    const keys = Array.from(
      { length: Math.min(32, total - start) },
      (_, i) => 'archive.' + (start + i),
    );
    const rows = await tx.getAll<{ key: string; value: string }>(
      'SELECT key,value FROM game_library_meta WHERE workspace_id=? AND generation=? AND key IN (' +
        keys.map(() => '?').join(',') +
        ') LIMIT 32',
      [...scope, ...keys],
    );
    const map = new Map(rows.map((row) => [row.key, row.value]));
    for (const k of keys) {
      const text = map.get(k);
      check(text, 'projection_mismatch');
      records.push(parseHistorical(text));
    }
  }
  const header = records[0];
  const firstGame = 1 + counts.foldersCopied;
  const firstDelete = firstGame + counts.gamesCopied;
  const folders = new Map(records.slice(1, firstGame).map((f) => [f.id, f]));
  const doc = {
    ...header.extra,
    version: header.version,
    ...(header.hasFolders ? { folders: header.order.map((id: string) => folders.get(id)) } : {}),
    games: records.slice(firstGame, firstDelete),
    ...(header.hasDeleted ? { syncDeletedIds: records.slice(firstDelete) } : {}),
  };
  return { doc, lib: historicalLibrary(doc), counts, proofs, max, scope };
}

export async function publishedDocument(
  tx: Db,
  owner: string,
  generation: number,
  operation: string,
  workspace: string | null,
) {
  const { doc, lib, counts, proofs, max, scope } = await readSealedMigrationDocument(
    tx,
    owner,
    generation,
    operation,
    workspace,
  );
  const edits = new Map<string, TitleEdit>();
  const prefix = 'title.' + generation + '.';
  for (let i = 0; i < lib.games.length; i += 32) {
    const games = lib.games.slice(i, i + 32);
    const rows = await tx.getAll<TitleEdit & { id: string; proof: string | null }>(
      `SELECT g.id,g.display_name,g.updated_at,g.revision,m.value proof FROM games g LEFT JOIN game_library_meta m
       ON m.workspace_id=g.workspace_id AND m.generation=0 AND m.key=?||g.id
       WHERE g.workspace_id=? AND g.generation=? AND g.id IN (${games.map(() => '?').join(',')}) LIMIT 32`,
      [prefix, ...scope, ...games.map((g) => g.id)],
    );
    const baseline = new Map(games.map((g) => [g.id, g.revision ?? 1]));
    for (const { id, proof, display_name, updated_at, revision } of rows) {
      if (proof === null) continue;
      const edit = { display_name, updated_at, revision };
      check(
        revision > baseline.get(id)! &&
          proof === (await sha256Hex(JSON.stringify([owner, generation, id, edit]))),
        'projection_mismatch',
      );
      edits.set(id, edit);
    }
  }
  const seals = await tx.getFirst<{ n: number }>(
    'SELECT COUNT(*) n FROM game_library_meta WHERE workspace_id=? AND generation=0 AND key GLOB ?',
    [owner, prefix + '*'],
  );
  check(seals?.n === edits.size, 'projection_mismatch');
  await verifyRows(
    tx,
    scope,
    lib,
    counts,
    proofs.targetGenerationSha256,
    proofs.lastBatchSha256,
    edits,
  );
  for (const game of doc.games) {
    const edit = edits.get(game.id);
    if (edit)
      Object.assign(game, {
        displayName: edit.display_name,
        updatedAt: edit.updated_at,
        revision: edit.revision,
      });
  }
  historicalLibrary(doc);
  const text = JSON.stringify(doc);
  check(utf8ByteLength(text) <= max, 'record_too_large');
  return text;
}
