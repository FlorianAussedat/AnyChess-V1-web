/**
 * Lot 02C pass 5 — targeted post-publication library edits.
 *
 * Ordinary edits mutate the active SQL generation in place. Sealed migration
 * archives stay untouched; each edit records a durable mutation seal in the
 * same transaction as the SQL writes.
 * Full-generation restore remains available for workspace restore only.
 */
import type { GameLibrarySnapshot } from '../types.ts';
import type { OpeningsSqlDatabase as Db } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { isUnfiledGameFolder, UNFILED_GAME_FOLDER_ID } from '../unfiledFolder.ts';
import { requireProof as check } from './historicalLibrary.ts';
import { assertLibraryContinuity, openPublishedStore, type LibraryContinuity } from './publishedStore.ts';
import { libraryRoute } from './migrationCoordinator.ts';
import { sealMutation } from './publishedArchive.ts';
import { importDoneKey, importJournalKey, importPayloadKey } from './importAdmission.ts';
import { importDigest, sameDurableImport, type DurableImportGame } from './importIdentity.ts';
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
  | { kind: 'add'; games: DurableImportGame[] }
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
  epoch: number;
  generation: string;
  lock: string;
  identity: string | null;
};

function asStored(game: DurableImportGame): StoredGameRecord {
  return {
    ...game,
    revision: 1,
  };
}

async function readJournal(tx: Db, owner: string, generation: number): Promise<ImportJournal | null> {
  const row = await tx.getFirst<{ value: string }>(
    'SELECT value FROM game_library_meta WHERE workspace_id=? AND generation=0 AND key=?',
    [owner, importJournalKey(generation)],
  );
  if (!row) return null;
  const parsed = JSON.parse(row.value) as ImportJournal;
  check(
    parsed &&
      typeof parsed.operation === 'string' &&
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

async function resolveImportFolders(
  store: Awaited<ReturnType<typeof openPublishedStore>>,
  games: DurableImportGame[],
) {
  const ids = new Set<string>();
  const folders: Array<string | null> = [];
  for (const game of games) {
    check(typeof game.id === 'string' && game.id.length > 0, 'game_id_required');
    check(!ids.has(game.id), 'import_conflict');
    ids.add(game.id);
    if (game.folderId) {
      check(await store.folder(game.folderId), 'folder_not_found');
      folders.push(game.folderId);
    } else {
      const unfiled = await store.folder(UNFILED_GAME_FOLDER_ID);
      check(unfiled, 'folder_unfiled_missing');
      folders.push(unfiled.id);
    }
  }
  return folders;
}

async function readDone(tx: Db, owner: string, generation: number, digest: string) {
  const row = await tx.getFirst<{ value: string }>(
    'SELECT value FROM game_library_meta WHERE workspace_id=? AND generation=0 AND key=?',
    [owner, importDoneKey(generation, digest)],
  );
  if (!row) return null;
  return JSON.parse(row.value) as { digest: string; operation: string; ids: string[]; total: number };
}

async function assertContinuity(port: RecoveryPort, continuity: LibraryContinuity) {
  await port.db.withTransaction((tx) =>
    assertLibraryContinuity(tx, port.owner, port.kv, continuity),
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
  session?: LibraryContinuity,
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
      // A kept store stays bound to the continuity captured when its session opened.
      // Sampling the live route here would let that store adopt a later generation.
      const continuity = session
        ? await port.db.withTransaction((tx) =>
            assertLibraryContinuity(tx, port.owner, port.kv, session),
          )
        : await port.db.withTransaction((tx) =>
            assertLibraryContinuity(tx, port.owner, port.kv),
          );

      await assertCurrent();
      await assertOwner();
      await assertContinuity(port, continuity);

      if (edit.kind === 'add' && edit.games.length > 1) {
        const id = await applyJournaledAdd(
          port,
          edit.games,
          generation,
          route,
          continuity,
          assertCurrent,
          assertOwner,
        );
        await assertCurrent();
        await assertOwner();
        return emptyResult(id, route);
      }

      let id = '';
      await port.db.withTransaction(async (tx) => {
        await assertRoute(tx, port.owner, route);
        await assertLibraryContinuity(tx, port.owner, port.kv, continuity);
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
      await assertContinuity(port, continuity);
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
  games: DurableImportGame[],
  generation: number,
  route: { epoch: number; generation: string | null; backend: string },
  continuity: LibraryContinuity,
  assertCurrent: () => Promise<void>,
  assertOwner: () => Promise<void> | void,
) {
  const ids = games.map((game) => game.id);
  const prepared = await port.db.withTransaction(async (tx) => {
    await assertRoute(tx, port.owner, route);
    await assertLibraryContinuity(tx, port.owner, port.kv, continuity);
    const journal = await readJournal(tx, port.owner, generation);
    const store = await openPublishedStore(tx, port.owner, port.kv, { importResume: true });
    try {
      const folders = await resolveImportFolders(store, games);
      const digest = await importDigest(games, folders);
      if (journal) {
        check(journal.digest === digest && journal.operation === digest, 'import_conflict');
        check(journal.total === games.length && journal.ids.join('\0') === ids.join('\0'), 'import_conflict');
        check(
          journal.epoch === continuity.route.epoch &&
            journal.generation === continuity.route.generation &&
            journal.lock === continuity.route.lock &&
            journal.identity === continuity.identity,
          'stale_library',
        );
        return { journal, digest, folders };
      }
      const done = await readDone(tx, port.owner, generation, digest);
      let present = 0;
      for (let i = 0; i < games.length; i++) {
        const existing = await store.game(games[i]!.id);
        if (!existing) continue;
        present += 1;
        if (!done) check(sameDurableImport(existing, games[i]!, folders[i] ?? null), 'import_conflict');
      }
      if (done) {
        check(done.digest === digest && done.ids.join('\0') === ids.join('\0'), 'import_conflict');
        check(present === games.length, 'import_conflict');
        return { journal: null, digest, folders };
      }
      if (present === games.length) {
        for (let i = 0; i < games.length; i++) {
          const existing = await store.game(games[i]!.id);
          check(existing && sameDurableImport(existing, games[i]!, folders[i] ?? null), 'import_conflict');
        }
        return { journal: null, digest, folders };
      }
      check(present === 0, 'import_conflict');
      const next: ImportJournal = {
        operation: digest,
        digest,
        cursor: 0,
        total: games.length,
        ids,
        epoch: continuity.route.epoch,
        generation: continuity.route.generation,
        lock: continuity.route.lock,
        identity: continuity.identity,
      };
      await tx.run('INSERT INTO game_library_meta VALUES(?,0,?,?)', [
        port.owner,
        importJournalKey(generation),
        JSON.stringify(next),
      ]);
      await tx.run('INSERT INTO game_library_meta VALUES(?,0,?,?)', [
        port.owner,
        importPayloadKey(generation, digest),
        JSON.stringify(games),
      ]);
      return { journal: next, digest, folders };
    } finally {
      store.retire();
    }
  });

  if (!prepared.journal) return games[games.length - 1]?.id ?? '';
  const { digest, folders } = prepared;

  for (let start = prepared.journal.cursor; start < games.length; start += IMPORT_BATCH) {
    await assertCurrent();
    await assertOwner();
    await assertContinuity(port, continuity);
    const batch = games.slice(start, start + IMPORT_BATCH);
    await port.db.withTransaction(async (tx) => {
      await assertRoute(tx, port.owner, route);
      await assertLibraryContinuity(tx, port.owner, port.kv, continuity);
      const journal = await readJournal(tx, port.owner, generation);
      check(journal && journal.digest === digest && journal.cursor === start, 'import_conflict');
      const store = await openPublishedStore(tx, port.owner, port.kv, { importResume: true });
      try {
        await resolveImportFolders(store, batch);
        for (let i = 0; i < batch.length; i++) {
          const game = batch[i]!;
          const folderId = folders[start + i] ?? null;
          const existing = await store.game(game.id);
          if (existing) {
            check(sameDurableImport(existing, game, folderId), 'import_conflict');
            continue;
          }
          await store.createGame(asStored({ ...game, folderId }));
          const stored = await store.game(game.id);
          check(stored && sameDurableImport(stored, game, folderId), 'import_conflict');
        }
        const next: ImportJournal = { ...journal, cursor: start + batch.length };
        await tx.run(
          'UPDATE game_library_meta SET value=? WHERE workspace_id=? AND generation=0 AND key=?',
          [JSON.stringify(next), port.owner, importJournalKey(generation)],
        );
      } finally {
        store.retire();
      }
    });
    const { maybeCutImportJournal } = await import('./importJournalCut.ts');
    maybeCutImportJournal(start + batch.length, games.length);
  }

  let id = games[games.length - 1]?.id ?? '';
  await assertCurrent();
  await assertOwner();
  await assertContinuity(port, continuity);
  await port.db.withTransaction(async (tx) => {
    await assertRoute(tx, port.owner, route);
    await assertLibraryContinuity(tx, port.owner, port.kv, continuity);
    const journal = await readJournal(tx, port.owner, generation);
    check(journal && journal.digest === digest && journal.cursor === games.length, 'import_conflict');
    const store = await openPublishedStore(tx, port.owner, port.kv, { importResume: true });
    try {
      for (let i = 0; i < games.length; i++) {
        const existing = await store.game(games[i]!.id);
        check(existing && sameDurableImport(existing, games[i]!, folders[i] ?? null), 'import_conflict');
        id = games[i]!.id;
      }
      await sealMutation(tx, port.owner, generation, {
        kind: 'add',
        id,
        at: Date.now(),
      });
      await tx.run('INSERT INTO game_library_meta VALUES(?,0,?,?)', [
        port.owner,
        importDoneKey(generation, digest),
        JSON.stringify({ digest, operation: digest, ids, total: games.length }),
      ]);
      await tx.run(
        'DELETE FROM game_library_meta WHERE workspace_id=? AND generation=0 AND key=?',
        [port.owner, importJournalKey(generation)],
      );
      await assertRoute(tx, port.owner, route);
    } finally {
      store.retire();
    }
  });
  return id;
}
