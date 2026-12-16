import type { OpeningsSqlDatabase as Db } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import type { KeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { ANYCHESS_BACKUP_LIMITS } from '../../personalBackup/types.ts';
import { utf8ByteLength } from '../../personalBackup/integrity.ts';
import { historicalLibrary, parseHistorical, requireProof as check } from './historicalLibrary.ts';
import { inspectLibraryRoute, libraryRoute } from './migrationCoordinator.ts';
import { identity } from './migrationSource.ts';
import { mutationSequence, publishedDocument, readSealedMigrationDocument } from './publishedArchive.ts';
import { openPublishedStore } from './publishedStore.ts';
import { projectionFingerprints } from './fingerprints.ts';
import type { StoredGameRecord } from './types.ts';

type Space = { owner: string; kv: KeyValueStorage };

/**
 * Library text used by personal export and by restore confirmSafety.
 *
 * No structural seal for the active generation: sealed archive + title seals,
 * then verifyRows. After a sealed structural edit on this generation: live SQL,
 * checked against the exported rows, counts, fingerprints and SQLite integrity.
 * The sealed archive is read only for extras SQL does not store.
 */
export async function publishedLibraryText(
  tx: Db,
  { owner, kv }: Space,
  opts?: { restoreInspection?: boolean },
) {
  const restoreInspection = opts?.restoreInspection === true;
  const route = await (restoreInspection ? inspectLibraryRoute : libraryRoute)(tx, owner);
  check(route.lock && route.generation, 'backend_invalid');
  const generation = Number(route.generation);
  const workspace = await identity(kv, owner);
  const pendingImport = await tx.getFirst<{ value: string }>(
    'SELECT value FROM game_library_meta WHERE workspace_id=? AND generation=0 AND key=?',
    [owner, 'import.journal.' + generation],
  );
  check(!pendingImport, 'import_pending');
  const sealCount = await mutationSequence(tx, owner, generation);
  if (!sealCount) {
    await openPublishedStore(tx, owner, kv, { restoreInspection });
    const text = await publishedDocument(tx, owner, generation, route.lock, workspace);
    return {
      operation: route.lock,
      epoch: route.epoch,
      generation,
      workspace,
      text,
      source: 'sealed' as const,
    };
  }
  const store = await openPublishedStore(tx, owner, kv, { restoreInspection });
  const { doc: archived } = await readSealedMigrationDocument(
    tx,
    owner,
    generation,
    route.lock,
    workspace,
  );
  const live = await store.exportLiveLibrary();
  await verifyLiveSql(tx, owner, generation, live);
  const byId = new Map(
    (archived.games as Array<{ id: string; extra?: unknown }>).map((g) => [g.id, g]),
  );
  const { version: _v, folders: _f, games: _g, syncDeletedIds: _d, ...docExtra } = archived as Record<
    string,
    unknown
  > & {
    version: number;
    folders: unknown;
    games: unknown;
    syncDeletedIds?: unknown;
  };
  const archivedFolders = new Map(
    ((archived.folders ?? []) as Array<Record<string, unknown> & { id: string }>).map((folder) => [
      folder.id,
      folder,
    ]),
  );
  const merged = {
    ...docExtra,
    version: 2 as const,
    folders: live.folders.map((folder) => {
      const prior = archivedFolders.get(folder.id);
      return prior ? { ...prior, ...folder } : folder;
    }),
    games: live.games.map((game) => {
      const prior = byId.get(game.id);
      return prior && Object.prototype.hasOwnProperty.call(prior, 'extra')
        ? { ...game, extra: prior.extra }
        : game;
    }),
    syncDeletedIds: live.syncDeletedIds,
  };
  store.retire();
  historicalLibrary(parseHistorical(JSON.stringify(merged)));
  const text = JSON.stringify(merged);
  check(utf8ByteLength(text) <= ANYCHESS_BACKUP_LIMITS.maxSingleDocBytes, 'record_too_large');
  return {
    operation: route.lock,
    epoch: route.epoch,
    generation,
    workspace,
    text,
    source: 'live' as const,
  };
}

async function verifyLiveSql(
  tx: Db,
  owner: string,
  generation: number,
  live: {
    folders: Array<{
      id: string;
      name: string;
      parentId: string | null;
      systemKey?: string | null;
      createdAt: number;
      updatedAt: number;
    }>;
    games: StoredGameRecord[];
    syncDeletedIds: string[];
  },
) {
  const scope: [string, number] = [owner, generation];
  const folders = await tx.getAll<{
    id: string;
    name: string;
    parent_id: string | null;
    system_key: string | null;
    created_at: number;
    updated_at: number;
  }>(
    `SELECT id,name,parent_id,system_key,created_at,updated_at
     FROM game_folders WHERE workspace_id=? AND generation=?`,
    scope,
  );
  check(folders.length === live.folders.length, 'count_mismatch');
  const folderById = new Map(folders.map((row) => [row.id, row]));
  for (const folder of live.folders) {
    const row = folderById.get(folder.id);
    check(
      row &&
        row.name === folder.name &&
        (row.parent_id ?? null) === (folder.parentId ?? null) &&
        (row.system_key ?? null) === (folder.systemKey ?? null) &&
        row.created_at === folder.createdAt &&
        row.updated_at === folder.updatedAt,
      'projection_mismatch',
    );
    folderById.delete(folder.id);
  }
  check(folderById.size === 0, 'projection_mismatch');

  const games = await tx.getAll<{
    id: string;
    folder_id: string | null;
    display_name: string | null;
    moves_fingerprint: string;
    content_fingerprint: string;
    annotation_fingerprint: string;
    revision: number;
    updated_at: number;
  }>(
    `SELECT id,folder_id,display_name,moves_fingerprint,content_fingerprint,
            annotation_fingerprint,revision,updated_at
     FROM games WHERE workspace_id=? AND generation=?`,
    scope,
  );
  check(games.length === live.games.length, 'count_mismatch');
  const gameById = new Map(games.map((row) => [row.id, row]));
  const fingerprint = projectionFingerprints();
  let annotations = 0;
  for (const game of live.games) {
    const row = gameById.get(game.id);
    const fp = await fingerprint(game);
    check(
      row &&
        (row.folder_id ?? null) === (game.folderId ?? null) &&
        (row.display_name ?? null) === (game.displayName ?? null) &&
        row.revision === (game.revision ?? 1) &&
        row.updated_at === (game.updatedAt ?? game.source.importedAt) &&
        row.moves_fingerprint === fp.moves &&
        row.content_fingerprint === fp.content &&
        row.annotation_fingerprint === fp.annotation,
      'projection_mismatch',
    );
    gameById.delete(game.id);
    annotations += game.annotations?.length ?? 0;
  }
  check(gameById.size === 0, 'projection_mismatch');

  const deleted = await tx.getAll<{ id: string }>(
    'SELECT id FROM game_deleted_entities WHERE workspace_id=? AND generation=?',
    scope,
  );
  check(deleted.length === live.syncDeletedIds.length, 'count_mismatch');
  const deletedIds = new Set(deleted.map((row) => row.id));
  for (const id of live.syncDeletedIds) check(deletedIds.delete(id), 'projection_mismatch');
  check(deletedIds.size === 0, 'projection_mismatch');

  const annotationCount = await tx.getFirst<{ n: number }>(
    'SELECT COUNT(*) AS n FROM game_annotations WHERE workspace_id=? AND generation=?',
    scope,
  );
  const sourceCount = await tx.getFirst<{ n: number }>(
    'SELECT COUNT(*) AS n FROM game_sources WHERE workspace_id=? AND generation=?',
    scope,
  );
  check(annotationCount?.n === annotations, 'count_mismatch');
  check(sourceCount?.n === live.games.length, 'count_mismatch');
  check(!(await tx.getFirst('PRAGMA foreign_key_check')), 'foreign_key');
  const integrity = await tx.getAll<{ integrity_check: string }>('PRAGMA integrity_check');
  check(integrity.length === 1 && integrity[0]?.integrity_check === 'ok', 'integrity');
}
