/**
 * Lot 02C pass 5 — targeted post-publication library edits.
 *
 * Ordinary edits mutate the active SQL generation in place. Sealed migration
 * archives stay untouched; each edit records a durable mutation seal.
 * Full-generation restore remains available for workspace restore only.
 */
import type { GameLibrarySnapshot, ImportedChessGame } from '../types.ts';
import { isUnfiledGameFolder, UNFILED_GAME_FOLDER_ID } from '../unfiledFolder.ts';
import { requireProof as check } from './historicalLibrary.ts';
import { openPublishedStore } from './publishedStore.ts';
import { libraryRoute } from './migrationCoordinator.ts';
import { sealMutation } from './publishedArchive.ts';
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

function asStored(game: ImportedChessGame): StoredGameRecord {
  return {
    ...game,
    revision: game.updatedAt ? 1 : 1,
  };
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
      const store = await openPublishedStore(port.db, port.owner, port.kv);
      const route = await port.db.withTransaction((tx) => libraryRoute(tx, port.owner));
      check(route.backend === 'sqlite_v1' && route.generation, 'consumer_suspended');
      const generation = Number(route.generation);
      let id =
        edit.kind === 'unfiled' || edit.kind === 'add' || edit.kind === 'createFolder'
          ? ''
          : edit.id;

      await assertCurrent();
      await assertOwner();

      switch (edit.kind) {
        case 'unfiled': {
          const existing = await store.folder(UNFILED_GAME_FOLDER_ID);
          if (existing) {
            id = existing.id;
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

      await port.db.withTransaction(async (tx) => {
        await sealMutation(tx, port.owner, generation, {
          kind: edit.kind,
          id,
          at: Date.now(),
        });
      });

      await assertCurrent();
      await assertOwner();
      // Never force a full localSnapshot here — large corpora refuse page budgets.
      // Callers re-read the touched entity via published store APIs.
      const live = await port.db.withTransaction((tx) => libraryRoute(tx, port.owner));
      check(
        live.epoch === route.epoch && live.generation === route.generation,
        'stale_library',
      );
      store.retire();
      const empty: GameLibrarySnapshot = {
        version: 2,
        folders: [],
        games: [],
        syncDeletedIds: [],
      };
      return { id, snapshot: empty, epoch: route.epoch, generation };
    },
    { liveStorage: port.kv, db: port.db, detail: edit.kind },
  );
}
