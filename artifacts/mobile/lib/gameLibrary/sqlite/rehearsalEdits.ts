/**
 * Lot 02C pass 5 — targeted post-publication library edits.
 *
 * Ordinary edits mutate the active SQL generation in place. Sealed migration
 * archives stay untouched; each edit records a durable mutation seal in the
 * same transaction as the SQL writes.
 * Full-generation restore remains available for workspace restore only.
 */
import type { GameLibrarySnapshot, ImportedChessGame } from '../types.ts';
import type { OpeningsSqlDatabase as Db } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { isUnfiledGameFolder, UNFILED_GAME_FOLDER_ID } from '../unfiledFolder.ts';
import { requireProof as check } from './historicalLibrary.ts';
import { openPublishedStore } from './publishedStore.ts';
import { libraryRoute } from './migrationCoordinator.ts';
import { sealMutation } from './publishedArchive.ts';
import { sha256Hex } from './fingerprints.ts';
import { runStorageExclusive } from '../../storage/storageCoordination.ts';
import type { RecoveryPort } from './workspaceRecovery.ts';
import type { StoredGameRecord } from './types.ts';

export type Edit =
  | { kind: 'unfiled' }
  | { kind: 'createFolder'; name: string; parentId: string | null }
  | { kind: 'renameFolder'; id: string; name: string }
  | { kind: 'deleteFolder'; id: string; contents: boolean }
  | { kind: 'move'; id: string; folderId: string | null }
  | { kind: 'delete'; id: string }
  | { kind: 'add'; games: ImportedChessGame[] }
  | {
      kind: 'annotate';
      id: string;
      annotations: NonNullable<StoredGameRecord['annotations']>;
    };

const KNOWN_EDITS = new Set([
  'unfiled',
  'createFolder',
  'renameFolder',
  'deleteFolder',
  'move',
  'delete',
  'add',
  'annotate',
]);

const IMPORT_BATCH = 8;

type ImportJournal = {
  operation: string;
  digest: string;
  cursor: number;
  total: number;
  ids: string[];
};

function asStored(game: ImportedChessGame): StoredGameRecord {
  return {
    ...game,
    revision: game.updatedAt ? 1 : 1,
  };
}

function journalKey(generation: number) {
  return 'import.journal.' + generation;
}

function importIdentity(game: ImportedChessGame) {
  return {
    id: game.id,
    fingerprint: game.fingerprint,
    folderId: game.folderId ?? null,
    displayName: game.displayName ?? null,
    rawPgn: game.source?.rawPgn ?? null,
    annotations: 'annotations' in game ? (game.annotations ?? null) : null,
  };
}

async function importDigest(games: ImportedChessGame[]) {
  return sha256Hex(JSON.stringify(games.map(importIdentity)));
}

async function readJournal(tx: Db, owner: string, generation: number): Promise<ImportJournal | null> {
  const row = await tx.getFirst<{ value: string }>(
    'SELECT value FROM game_library_meta WHERE workspace_id=? AND generation=0 AND key=?',
    [owner, journalKey(generation)],
  );
  if (!row) return null;
  const parsed = JSON.parse(row.value) as ImportJournal;
  check(
    parsed &&
      typeof parsed.operation === 'string' &&
      typeof parsed.digest === 'string' &&
      Number.isSafeInteger(parsed.cursor) &&
      Number.isSafeInteger(parsed.total) &&
      Array.isArray(parsed.ids),
    'import_conflict',
  );
  return parsed;
}

function sameImport(existing: StoredGameRecord, incoming: ImportedChessGame) {
  return (
    (existing.source?.rawPgn ?? null) === (incoming.source?.rawPgn ?? null) &&
    JSON.stringify(existing.annotations ?? null) ===
      JSON.stringify(('annotations' in incoming ? incoming.annotations : undefined) ?? null) &&
    (incoming.folderId == null || (existing.folderId ?? null) === incoming.folderId)
  );
}

async function assertRoute(
  tx: Db,
  owner: string,
  route: { epoch: number; generation: string | null; backend: string },
) {
  const live = await libraryRoute(tx, owner);
  check(live.backend === 'sqlite_v1' && live.generation, 'consumer_suspended');
  check(live.epoch === route.epoch && live.generation === route.generation, 'stale_library');
  return live;
}

async function applyStructuralEdit(
  store: Awaited<ReturnType<typeof openPublishedStore>>,
  edit: Edit,
) {
  let id =
    edit.kind === 'unfiled' || edit.kind === 'add' || edit.kind === 'createFolder' ? '' : edit.id;
  let seal = true;
  switch (edit.kind) {
    case 'unfiled': {
      const existing = await store.folder(UNFILED_GAME_FOLDER_ID);
      if (existing) {
        id = existing.id;
        seal = false;
        break;
      }
      const folder = await store.createFolder('Non classées', null, {
        systemKey: 'unfiled',
        id: UNFILED_GAME_FOLDER_ID,
      });
      id = folder.id;
      break;
    }
    case 'createFolder': {
      const folder = await store.createFolder(edit.name, edit.parentId);
      id = folder.id;
      break;
    }
    case 'renameFolder': {
      const folder = await store.folder(id);
      check(folder && !isUnfiledGameFolder(folder), 'folder_locked');
      const updated = await store.renameFolder(id, edit.name);
      check(updated, 'folder_missing');
      break;
    }
    case 'deleteFolder': {
      check(await store.folder(id), 'folder_missing');
      await store.deleteFolder(id, { deleteContents: edit.contents });
      break;
    }
    case 'move': {
      const game = await store.game(id);
      check(game, 'game_missing');
      const moved = await store.moveGame(id, edit.folderId);
      check(moved, 'game_missing');
      break;
    }
    case 'delete': {
      check(await store.game(id), 'game_missing');
      await store.deleteGame(id);
      break;
    }
    case 'add': {
      for (const game of edit.games) {
        const created = await store.createGame(asStored(game));
        id = created.id;
      }
      break;
    }
    case 'annotate': {
      const updated = await store.updateGame(id, { annotations: edit.annotations });
      check(updated, 'game_missing');
      break;
    }
    default: {
      const unknown = edit as { kind?: string };
      throw Object.assign(new Error('unknown_edit'), { kind: unknown.kind ?? null });
    }
  }
  return { id, seal };
}

function emptyResult(
  id: string,
  route: { epoch: number; generation: string | null },
) {
  const empty: GameLibrarySnapshot = {
    version: 2,
    folders: [],
    games: [],
    syncDeletedIds: [],
  };
  return { id, snapshot: empty, epoch: route.epoch, generation: Number(route.generation) };
}

/**
 * Apply one structural edit without rebuilding the library generation.
 * Returns the same generation; archives remain the historical migration proof.
 */
export async function applyRehearsalEdit(
  port: RecoveryPort,
  edit: Edit,
  assertCurrent: () => Promise<void>,
) {
  return runStorageExclusive(
    'library-mutation',
    port.owner,
    async (assertOwner) => {
      await assertCurrent();
      await assertOwner();
      const unknown = edit as { kind?: string };
      if (!KNOWN_EDITS.has(unknown.kind ?? '')) {
        throw Object.assign(new Error('unknown_edit'), { kind: unknown.kind ?? null });
      }
      const route = await port.db.withTransaction((tx) => libraryRoute(tx, port.owner));
      check(route.backend === 'sqlite_v1' && route.generation, 'consumer_suspended');
      const generation = Number(route.generation);

      await assertCurrent();
      await assertOwner();

      if (edit.kind === 'add' && edit.games.length > 1) {
        const id = await applyJournaledAdd(port, edit.games, generation, route, assertCurrent, assertOwner);
        await assertCurrent();
        await assertOwner();
        return emptyResult(id, route);
      }

      let id = '';
      await port.db.withTransaction(async (tx) => {
        await assertRoute(tx, port.owner, route);
        const pending = await readJournal(tx, port.owner, generation);
        check(!pending, 'import_pending');
        const store = await openPublishedStore(tx, port.owner, port.kv);
        try {
          const applied = await applyStructuralEdit(store, edit);
          id = applied.id;
          if (applied.seal) {
            await sealMutation(tx, port.owner, generation, {
              kind: edit.kind,
              id,
              at: Date.now(),
            });
          }
          await assertRoute(tx, port.owner, route);
        } finally {
          store.retire();
        }
      });

      await assertCurrent();
      await assertOwner();
      // Never force a full localSnapshot here — large corpora refuse page budgets.
      // Callers re-read the touched entity via published store APIs.
      const live = await port.db.withTransaction((tx) => libraryRoute(tx, port.owner));
      check(live.epoch === route.epoch && live.generation === route.generation, 'stale_library');
      return emptyResult(id, route);
    },
    { liveStorage: port.kv, db: port.db, detail: edit.kind },
  );
}

async function applyJournaledAdd(
  port: RecoveryPort,
  games: ImportedChessGame[],
  generation: number,
  route: { epoch: number; generation: string | null; backend: string },
  assertCurrent: () => Promise<void>,
  assertOwner: () => Promise<void> | void,
) {
  const digest = await importDigest(games);
  const operation = digest;
  const ids = games.map((game) => game.id);

  const resumed = await port.db.withTransaction(async (tx) => {
    await assertRoute(tx, port.owner, route);
    const journal = await readJournal(tx, port.owner, generation);
    if (journal) {
      check(journal.digest === digest && journal.operation === operation, 'import_conflict');
      check(journal.total === games.length && journal.ids.join('\0') === ids.join('\0'), 'import_conflict');
      return journal;
    }
    const store = await openPublishedStore(tx, port.owner, port.kv);
    try {
      let present = 0;
      for (const game of games) {
        const existing = await store.game(game.id);
        if (!existing) continue;
        check(sameImport(existing, game), 'import_conflict');
        present += 1;
      }
      if (present === games.length) return null;
      check(present === 0, 'import_conflict');
      const next: ImportJournal = {
        operation,
        digest,
        cursor: 0,
        total: games.length,
        ids,
      };
      await tx.run('INSERT INTO game_library_meta VALUES(?,0,?,?)', [
        port.owner,
        journalKey(generation),
        JSON.stringify(next),
      ]);
      return next;
    } finally {
      store.retire();
    }
  });

  if (!resumed) return games[games.length - 1]?.id ?? '';

  for (let start = resumed.cursor; start < games.length; start += IMPORT_BATCH) {
    await assertCurrent();
    await assertOwner();
    const batch = games.slice(start, start + IMPORT_BATCH);
    await port.db.withTransaction(async (tx) => {
      await assertRoute(tx, port.owner, route);
      const journal = await readJournal(tx, port.owner, generation);
      check(journal && journal.digest === digest && journal.cursor === start, 'import_conflict');
      const store = await openPublishedStore(tx, port.owner, port.kv);
      try {
        for (const game of batch) {
          const existing = await store.game(game.id);
          if (existing) {
            check(sameImport(existing, game), 'import_conflict');
            continue;
          }
          await store.createGame(asStored(game));
        }
        const next: ImportJournal = { ...journal, cursor: start + batch.length };
        await tx.run(
          'UPDATE game_library_meta SET value=? WHERE workspace_id=? AND generation=0 AND key=?',
          [JSON.stringify(next), port.owner, journalKey(generation)],
        );
      } finally {
        store.retire();
      }
    });
  }

  let id = games[games.length - 1]?.id ?? '';
  await port.db.withTransaction(async (tx) => {
    await assertRoute(tx, port.owner, route);
    const journal = await readJournal(tx, port.owner, generation);
    check(journal && journal.digest === digest && journal.cursor === games.length, 'import_conflict');
    const store = await openPublishedStore(tx, port.owner, port.kv);
    try {
      for (const game of games) {
        const existing = await store.game(game.id);
        check(existing && sameImport(existing, game), 'import_conflict');
        id = game.id;
      }
      await sealMutation(tx, port.owner, generation, {
        kind: 'add',
        id,
        at: Date.now(),
      });
      await tx.run(
        'DELETE FROM game_library_meta WHERE workspace_id=? AND generation=0 AND key=?',
        [port.owner, journalKey(generation)],
      );
      await assertRoute(tx, port.owner, route);
    } finally {
      store.retire();
    }
  });
  return id;
}
